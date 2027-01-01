"""Isolated admin, account recovery, report scope and activity regressions."""
import json
import re
import secrets
import sqlite3
from contextlib import closing
from pathlib import Path
from tempfile import TemporaryDirectory
from time import monotonic, sleep, time
from unittest import TestCase, main

import duckdb
from werkzeug.security import generate_password_hash

from local_preview import ROOT, SECTIONS, auth, mounted, preview_app


class AdminChecks(TestCase):
    def setUp(self):
        folder = TemporaryDirectory(dir=ROOT/"instance")
        self.addCleanup(folder.cleanup)
        self.path = Path(folder.name)
        self.password = secrets.token_urlsafe(24)
        database, _ = auth.initialize(self.path)
        self.email = "test-owner@example.org"
        with closing(auth.connect(database)) as db, db:
            db.execute("INSERT INTO users VALUES(?,?,'admin')",(self.email,generate_password_hash(self.password)))
        with duckdb.connect() as db:
            db.sql("""SELECT *, date_trunc('month',air_date::DATE)::DATE AS report_month, 'North' AS zone,
                     'Test' AS advertiser, 'Test' AS category, 'Sample' AS brand, 'Direct' AS master_agency,
                     'Sister' AS sister_agency,
                     CASE WHEN channel='Second' THEN repeat('a',32) END AS adex_batch
                     FROM (VALUES ('India TV','2026-01-01','2026W01',145),('Second','2026-02-01','2026W05',16))
                     AS t(channel,air_date,year_week,airtime)""").write_parquet(str(self.path/"adex.parquet"))
        self.mail = {}
        self.app = preview_app(self.path,revenue_connect=self.remote,mail_sender=self.mail.__setitem__)
        self.control = self.app.extensions["adex_control"]
        self.enabled = self.path/"sections.json"
        self.enabled.write_text('["overview","zones","reports"]')
        self.app.config.update(TESTING=True,PREVIEW_SECTIONS=self.enabled)
        self.app.wsgi_app = mounted(self.app.wsgi_app)
        self.admin = self.app.test_client()
        self.signin(self.admin,self.email,self.password)
        self.user = self.app.test_client()
        self.reader = "reader@example.org"
        self.temp = secrets.token_urlsafe(24)

    def test_preview_does_not_share_original_site_files(self):
        from preview_8850.import_data import SNAPSHOT
        source = ROOT / "preview_8850"
        self.assertEqual(Path(self.app.static_folder), source / "static")
        for name in ("base.html", "overview.html", "login.html", "admin.html"):
            self.assertEqual(Path(self.app.jinja_env.get_template(name).filename), source / "templates" / name)
        self.assertEqual(SNAPSHOT, ROOT / "instance" / "preview" / "adex.parquet")
        self.assertEqual(self.app.config["SESSION_COOKIE_PATH"], "/Adex")
        self.assertNotEqual(self.app.config["SESSION_COOKIE_NAME"], "adex_session")

    def remote(self):
        db = sqlite3.connect(self.path/"synthetic.db")
        db.row_factory = sqlite3.Row
        return db

    def post(self,client,path,**fields):
        with client.session_transaction(path="/Adex/login") as session:
            fields["csrf"] = session["csrf"]
        return client.post("/Adex/"+path,data=fields)

    def signin(self,client,email,password,recovery="0"):
        client.get("/Adex/login")
        return self.post(client,"login",email=email,password=password,recovery=recovery)

    def manage(self,operation,email=None,**fields):
        return self.post(self.admin,"admin?tab=access",operation=operation,
                         email=email or self.reader,**fields)

    def create(self,role="viewer"):
        self.manage("add",password=self.temp,section="overview",role=role,scope="selected",channel="India TV")
        self.assertTrue(self.signin(self.user,self.reader,self.temp).location.endswith("/account"))
        self.assertEqual(self.user.get("/Adex/api/months").status_code,403)
        self.post(self.user,"account",operation="password",current=self.temp,
                  password=self.password,confirm=self.password)
        return self.signin(self.user,self.reader,self.password)

    def test_local_password_limits_and_email_as_explicit_password(self):
        self.control.revenue_connect = None
        access = "/Adex/admin?tab=access"
        self.assertIn('minlength="8"', self.admin.get(access + "&new=1").text)
        fields = dict(section="overview", role="viewer", scope="selected", channel="India TV")
        self.manage("add", password="short12", **fields)
        self.assertIn("8–256", self.admin.get(access).text)
        self.manage("add", password="eight123", **fields)
        self.assertIn('minlength="8"', self.admin.get(access + "&edit=" + self.reader).text)
        self.assertTrue(self.signin(self.user, self.reader, "eight123").location.endswith("/account"))
        self.assertIn('minlength="8"', self.user.get("/Adex/account").text)
        for new in ("short12", " " * 8, "a" * 257):
            self.post(self.user, "account", operation="password", current="eight123", password=new, confirm=new)
            self.assertIn("8–256", self.user.get("/Adex/account").text)
        self.post(self.user, "account", operation="password", current="eight123",
                  password=self.reader, confirm=self.reader)
        self.signin(self.user, self.reader, self.reader)
        self.assertEqual(self.user.get("/Adex/api/months").status_code, 200)
        self.manage("reset", password="short12")
        self.assertEqual(self.user.get("/Adex/api/months").status_code, 200)
        self.manage("reset", password="reset123")
        self.assertTrue(self.signin(self.user, self.reader, "reset123").location.endswith("/account"))
        self.post(self.user, "account", operation="password", current="reset123",
                  password="newpass8", confirm="newpass8")
        self.signin(self.user, self.reader, "newpass8")
        self.assertEqual(self.user.get("/Adex/api/months").status_code, 200)

    def test_recovery_planner_uses_distinct_filtered_shortlist(self):
        self.enabled.write_text('["sales-growth","opportunities"]')
        with duckdb.connect() as db:
            db.sql("""
                SELECT *, date_trunc('month',air_date::DATE)::DATE AS report_month,
                       'North' AS zone, 'Test' AS category, 'Brand' AS brand, 'Direct' AS master_agency
                FROM (VALUES
                    ('India TV','2025-01-01','2025W01','Returning lead',80),
                    ('India TV','2026-01-01','2026W01','Shared',10),
                    ('Second','2026-01-01','2026W01','Shared',20),
                    ('Second','2026-01-01','2026W01','Returning lead',40),
                    ('Third','2026-01-01','2026W01','RETURNING LEAD',60),
                    ('Third','2026-01-01','2026W01','New lead',30)
                ) AS t(channel,air_date,year_week,advertiser,airtime)
            """).write_parquet(str(self.path/"adex.parquet"))
        for channels, expected in [(["India TV","Second","Third"], 2),
                                   (["India TV","Second"], 1), (["India TV"], 0)]:
            params = {"channel": channels, "from": "2026-01-01", "to": "2026-01-01"}
            def report(section):
                return self.admin.get("/Adex/api/briefing", query_string={**params, "_section": section}).json
            growth = report("sales-growth")
            self.assertEqual(growth["clients"], [])
            self.assertEqual(growth["impact"]["shortlistCount"], expected)
            clients = report("opportunities")["clients"]
            self.assertEqual(sum(1 for _, now, _, peers in clients if not now and peers), expected)

    def test_channel_and_section_grants(self):
        self.create()
        comparison="/Adex/api/briefing?_section=overview&impact=1&channel=India+TV"
        self.assertEqual(self.admin.get(comparison).get_json()["impact"]["peerChannels"],["Second"])
        self.assertEqual(self.user.get(comparison).get_json()["impact"]["peerChannels"],[])
        other = self.admin.get(comparison.replace("India+TV","Second")).get_json()
        self.assertEqual(other["focus"], "Second")
        self.assertEqual(other["impact"]["peerChannels"], ["India TV"])
        for field in ("brand", "category", "master_agency"):
            self.assertEqual(other["impact"][field][0][1], 16)
        self.assertEqual(other["clients"][0][1], 16)
        data = self.user.get("/Adex/api/months").get_json()
        self.assertEqual(data["months"],["2026-01"])
        self.assertEqual(list(data["calendar"]),["2026-01-01"])
        self.assertEqual(self.user.get("/Adex/api/options/channel").json["values"],["India TV"])
        self.assertEqual(self.user.get("/Adex/api/months?channel=Second").json["months"],[])
        self.assertEqual(self.user.get("/Adex/api/options/channel?from=2026-01&to=2026-01").json["values"],["India TV"])
        self.assertEqual(self.user.get("/Adex/api/report").status_code,403)
        self.assertEqual(self.user.get("/Adex/admin?tab=activity").status_code,403)
        self.enabled.write_text("[]")
        dashboard = self.user.get("/Adex/").text
        self.assertIn('id="workspaceNav"', dashboard)
        self.assertIn("<h1>Dashboard</h1>", dashboard)
        self.assertNotIn('href="/Adex/admin', dashboard)
        self.assertNotIn('id="briefCards"', dashboard)
        self.assertIn('href="/Adex/admin?tab=activity"', self.admin.get("/Adex/").text)
        self.assertEqual(self.user.get("/Adex/api/months").status_code,403)
        self.manage("disable")
        self.assertEqual(self.user.get("/Adex/api/months").status_code,401)
        self.manage("enable")
        self.assertEqual(self.user.get("/Adex/api/months").status_code,401)

    def test_viewer_section_editor_and_legacy_access(self):
        self.enabled.write_text(json.dumps(list(SECTIONS)))
        self.create()
        extra_clients = "/Adex/api/channel-clients?_section=overview/extra"
        self.assertEqual(self.user.get(extra_clients).status_code,403)
        edit = "/Adex/admin?tab=access&edit=" + self.reader
        fields = self.admin.get(edit).text
        self.assertEqual(set(re.findall(r'name="section" value="([^"]+)"', fields)), set(SECTIONS))
        # Saving new grants must end a live viewer session.
        self.manage("edit",role="viewer",section=["overview/brand","overview/extra"])
        self.assertEqual(self.user.get("/Adex/api/months").status_code,401)
        self.signin(self.user,self.reader,self.password)
        self.assertIn('data-sections="overview/brand overview/extra"',self.user.get("/Adex/").text)
        self.assertEqual(self.user.get("/Adex/api/briefing?_section=overview").status_code,403)
        self.assertEqual(self.user.get("/Adex/api/briefing?_section=overview/brand&breakdown=brand").status_code,200)
        self.assertEqual(self.user.get("/Adex/api/briefing?_section=overview/extra&impact=1").status_code,200)
        self.enabled.write_text('["overview/extra"]')
        self.assertEqual(self.user.get(extra_clients).get_json()["channels"],["India TV"])
        self.assertEqual(self.user.get("/Adex/api/briefing?_section=activity").status_code,403)
        self.assertEqual(self.user.get("/Adex/api/briefing?_section=overview/brand&breakdown=brand").status_code,403)
        self.enabled.write_text(json.dumps(list(SECTIONS)))
        with closing(auth.connect(self.path/"accounts.sqlite3")) as db, db:
            db.execute("UPDATE adex_viewer_access SET sections=? WHERE username=?",
                       ("activity opportunities overview reports sales-analysis sales-growth zones",self.reader))
        self.assertEqual(self.admin.get(edit).text.count('name="section" value='),len(SECTIONS))
        legacy = self.user.get("/Adex/").text
        self.assertEqual(set(re.search(r'data-sections="([^"]+)"',legacy)[1].split()),set(SECTIONS)-{"testing","predictions"})
        self.assertNotIn('data-view="testing"',legacy)

    def test_prediction_access_is_separate_and_channel_scoped(self):
        self.enabled.write_text(json.dumps(list(SECTIONS)))
        self.create()
        api = "/Adex/api/predictions"
        self.assertEqual(self.user.get(api).status_code, 403)
        self.assertEqual(self.user.get(api+"/sales").status_code, 403)
        self.assertEqual(self.user.get(api+"/sales?mode=winback").status_code, 403)
        for query in ("?dimension=channel", "?horizon=0", "?horizon=365", "?mode=bad", "?mode=winback&dimension=brand"):
            self.assertEqual(self.admin.get(api+"/sales"+query).status_code, 400)
        denied = self.user.get("/Adex/").text
        self.assertNotIn('id="overviewPredictions"', denied)
        self.assertNotIn('data-view="predictions', denied)
        self.manage("edit", section="predictions", scope="selected", channel="Second")
        self.signin(self.user, self.reader, self.password)
        html = self.user.get("/Adex/").text
        self.assertIn('aria-controls="overviewPredictions"', html)
        self.assertEqual(re.findall(r'data-view="(predictions[^"]*)"',html),
                         ["predictions","predictions/winback","predictions/backtest","predictions/channel"])
        self.assertEqual(self.user.get("/Adex/api/briefing?_section=predictions").status_code, 403)
        self.assertIn("No India TV", self.user.get(api).json["message"])
        self.assertIn("No matching India TV", self.user.get(api+"/sales").json["message"])
        self.assertNotIn("peers", self.user.get(api+"/sales").json)
        self.assertNotIn("rows", self.user.get(api+"/sales?mode=winback").json)
        self.assertIn("Include India TV", self.admin.get(api+"/sales?mode=winback&channel=Second").json["message"])
        self.assertIn("No India TV", self.admin.get(api+"?channel=Second").json["message"])
        self.assertIn("More recent", self.admin.get(api+"?from=2026-01&to=2026-01").json["message"])

    def test_testing_requires_source_and_preserves_channel_limits(self):
        self.enabled.write_text(json.dumps(list(SECTIONS)))
        self.create()
        edit = "/Adex/admin?tab=access&edit=" + self.reader
        self.assertNotIn('data-view="testing"',self.user.get("/Adex/").text)
        self.manage("edit",section=["overview","testing"])
        self.assertIn("For Testing, select",self.admin.get(edit).text)
        self.assertEqual(self.user.get("/Adex/").status_code,200)
        self.manage("edit",section=["overview/brand","testing"])
        self.assertIn('value="testing" checked',self.admin.get(edit).text)
        self.assertEqual(self.user.get("/Adex/api/months").status_code,401)
        self.signin(self.user,self.reader,self.password)
        html = self.user.get("/Adex/").text
        self.assertIn('data-view="testing" data-reports="overview/brand"',html)
        api = "/Adex/api/briefing?_section="
        allowed = self.user.get(api+"overview/brand&breakdown=brand")
        self.assertEqual(allowed.json["breakdownRows"],[["Sample","India TV",145,None]])
        for path in ("testing","testing&breakdown=brand","overview/agency/master&breakdown=master_agency","zones","activity"):
            self.assertEqual(self.user.get(api+path).status_code,403,path)
        self.enabled.write_text('["testing"]')
        self.assertNotIn('matrix-preview.js',self.user.get("/Adex/").text)
        self.assertEqual(self.user.get("/Adex/api/months").status_code,403)
        self.enabled.write_text(json.dumps(list(SECTIONS)))
        self.manage("edit",section="overview/brand")
        self.signin(self.user,self.reader,self.password)
        self.assertNotIn('matrix-preview.js',self.user.get("/Adex/").text)

    def test_agency_grants_and_restricted_routes(self):
        self.enabled.write_text(json.dumps(list(SECTIONS)))
        self.create()
        api = "/Adex/api/"
        self.assertEqual(self.user.get(api+"briefing?_section=overview&breakdown=master_agency").status_code,403)
        self.manage("edit",role="viewer",section="overview/agency/sister",scope="selected",channel="India TV")
        self.signin(self.user,self.reader,self.password)
        result = self.user.get(api+"briefing?_section=overview/agency/sister&breakdown=sister_agency")
        self.assertEqual(result.status_code,200)
        self.assertEqual(result.json["breakdownRows"],[["Sister","India TV",145,None]])
        for route in ("briefing", "briefing?_section=overview/agency/sister",
                      "briefing?_section=overview/agency/sister&breakdown=master_agency",
                      "briefing?_section=overview/agency/sister&breakdown=sister_agency&impact=1",
                      "briefing?_section=overview/extra&impact=1", "briefing?_section=v4",
                      "sales-analysis", "sales-opportunities", "sales-growth/brand",
                      "channel-clients", "zone-channels", "yearly-overview"):
            with self.subTest(route=route):
                self.assertEqual(self.user.get(api+route).status_code,403)

    def test_report_grants_are_independent(self):
        self.enabled.write_text(json.dumps(list(SECTIONS)))
        self.create()
        api = "/Adex/api/"
        for grant, blocked in {
            "tables/channel": ("sales-growth/brand","sales-growth/monthly","channel-clients","zone-channels"),
            "tables/zones": ("report","yearly-overview?by=advertiser","sales-analysis"),
            "tables/advertiser": ("report","zone-channels","sales-growth/agency","sales-opportunities"),
            "tables/agency": ("report","channel-clients","sales-growth/brand","sales-growth/monthly"),
            "tables/category": ("report","sales-analysis","sales-growth/agency","sales-growth/movement"),
            "v4": ("report","yearly-overview","zone-channels?years=1","sales-growth/brand"),
        }.items():
            self.manage("edit",role="viewer",section=grant)
            self.signin(self.user,self.reader,self.password)
            for route in (*blocked,"briefing?_section=overview","briefing?_section=reports"):
                with self.subTest(grant=grant, route=route):
                    self.assertEqual(self.user.get(api+route).status_code,403)

    def test_role_boundaries(self):
        self.create("admin")
        uploads = self.user.get("/Adex/admin")
        self.assertEqual(uploads.status_code,200)
        self.assertIn('id="workspaceNav"', uploads.text)
        self.assertIn('href="/Adex/admin?tab=access"', uploads.text)
        self.assertIn('Super Admin', uploads.text)
        self.assertIn('href="/Adex/"', uploads.text)
        self.assertEqual(self.user.get("/Adex/admin/workbooks/status").status_code,200)
        self.assertEqual(self.user.get("/Adex/api/months").json["months"],["2026-01"])
        self.assertEqual(self.user.get("/Adex/api/report").status_code,403)
        for tab in ["channels","dates","gaps","rates","activity"]:
            self.assertEqual(self.user.get("/Adex/admin?tab="+tab).status_code,403)
        for path in ("logo/1", "fct-rate-template"):
            self.assertEqual(self.user.get("/Adex/admin/"+path).status_code,403)
        self.assertIn("Restore history", uploads.text)
        self.assertEqual(self.admin.post("/Adex/admin?tab=access",data=dict(operation="disable",email=self.reader)).status_code,403)
        self.assertNotIn('href="/Adex/admin?tab=activity"', self.user.get("/Adex/admin").text)
        self.post(self.user,"admin?tab=access",operation="disable",email=self.email)
        self.assertEqual(self.admin.get("/Adex/admin?tab=activity").status_code,200)

    def test_super_admin_lands_on_overview_and_can_open_uploads(self):
        response = self.create("admin")
        self.assertEqual(response.status_code, 303)
        self.assertEqual(response.location, "/Adex/")
        self.assertEqual(self.user.get(response.location).status_code, 200)
        self.assertEqual(self.user.get("/Adex/admin").status_code, 200)
        self.assertEqual(self.user.get("/Adex/admin?tab=rates").status_code, 403)

    def test_super_admin_delegation_and_reset(self):
        self.create("admin")
        path = "admin?tab=access"
        form = self.user.get("/Adex/"+path+"&new=1").text
        self.assertNotIn('value="admin"',form)
        self.assertNotIn('value="all"',form)
        self.assertNotIn('value="Second"',form)
        self.assertEqual(re.findall(r'name="section" value="([^"]+)"',form),["overview"])
        owner_form = self.admin.get("/Adex/"+path+"&new=1").text
        self.assertIn('value="admin"',owner_form)
        self.assertNotIn("uploader",owner_form.lower())
        local = "local@example.org"
        fields = dict(operation="add",email=local,role="viewer",password=self.temp,
                      section="overview",scope="selected",channel="India TV")
        for change in (dict(role="admin"),dict(role="uploader"),dict(scope="all"),
                       dict(section=["overview","zones"]),dict(channel=["India TV","Second"])):
            self.post(self.user,path,**{**fields,**change})
        self.manage("add",local,role="uploader",password=self.temp,section="overview")
        with closing(self.control.connect()) as db:
            self.assertIsNone(db.execute("SELECT 1 FROM users WHERE username=?",(local,)).fetchone())
        self.post(self.user,path,**fields)
        viewer = self.app.test_client()
        self.signin(viewer,local,self.temp)
        self.post(viewer,"account",operation="password",current=self.temp,
                  password=self.password,confirm=self.password)
        self.signin(viewer,local,self.password)
        self.assertEqual(viewer.get("/Adex/"+path).status_code,403)
        self.assertEqual(viewer.get("/Adex/api/months").json["months"],["2026-01"])
        self.post(self.user,path,operation="reset",email=local,password=self.temp)
        self.assertEqual(viewer.get("/Adex/api/months").status_code,401)
        self.assertTrue(self.signin(viewer,local,self.temp).location.endswith("/account"))
        self.manage("edit",local,role="viewer",section="overview",scope="all")
        for target in (local,self.reader,self.email):
            self.assertEqual(self.user.get("/Adex/"+path+"&edit="+target).status_code,403)
            self.post(self.user,path,operation="reset",email=target,password=secrets.token_urlsafe(24))
        self.assertTrue(self.signin(viewer,local,self.temp).location.endswith("/account"))
        self.assertEqual(self.user.get("/Adex/admin").status_code,200)
        self.manage("edit",role="admin",section="zones",scope="selected",channel="Second")
        self.assertEqual(self.user.get("/Adex/api/months").status_code,401)
        self.signin(self.user,self.reader,self.password)
        self.assertEqual(self.user.get("/Adex/api/months").json["months"],["2026-02"])
        self.assertEqual(self.user.get("/Adex/api/briefing?_section=overview").status_code,403)

    def test_delegated_access_lifecycle(self):
        """Grant, narrow, revoke, disable and reinstate a local viewer on two devices."""
        self.create("admin")
        delegate = self.user
        target = "local@example.org"
        path = "admin?tab=access"
        def change(op, **fields):
            response = self.post(delegate, path, operation=op, email=target, **fields)
            self.assertEqual(response.status_code, 303)

        change("add", role="viewer", section="overview", scope="selected",
               channel="India TV", password=self.temp)
        first, second = self.app.test_client(), self.app.test_client()
        self.signin(first, target, self.temp)
        self.post(first,"account",operation="password",current=self.temp,
                  password=self.password,confirm=self.password)
        for client in (first, second):
            self.signin(client,target,self.password)
            self.assertEqual(client.get("/Adex/api/months").json["months"], ["2026-01"])
            self.assertEqual(client.get("/Adex/admin?tab=access").status_code, 403)
            self.assertEqual(self.post(client,path,operation="disable",email=self.reader).status_code,403)
        change("revoke")
        for client in (first,second):
            self.assertEqual(client.get("/Adex/api/months").status_code,401)
        self.signin(first,target,self.password)
        change("disable")
        self.assertEqual(first.get("/Adex/api/months").status_code,401)
        self.assertTrue(self.signin(second,target,self.password).location.endswith("/login"))
        change("enable")
        self.assertEqual(first.get("/Adex/api/months").status_code,401)
        self.signin(first,target,self.password)
        self.manage("edit",role="admin",section=["overview","zones"],scope="all")
        self.signin(delegate,self.reader,self.password)
        change("edit",role="viewer",section=["overview","zones"],scope="all")
        self.assertEqual(first.get("/Adex/api/months").status_code,401)
        self.signin(first,target,self.password)
        self.assertEqual(first.get("/Adex/api/months").json["months"], ["2026-01","2026-02"])
        change("edit",role="viewer",section="zones",scope="selected",channel="Second")
        self.signin(first,target,self.password)
        self.assertEqual(first.get("/Adex/api/months").json["months"], ["2026-02"])
        self.assertEqual(first.get("/Adex/api/briefing?_section=overview").status_code,403)
        self.assertEqual(first.get("/Adex/api/briefing?_section=zones").status_code,200)

    def test_concurrent_access_edits_and_partial_update(self):
        self.create("admin")
        path = "admin?tab=access&edit=" + self.reader
        page = self.admin.get("/Adex/"+path)
        version = re.search('name="access_version" value="([^"]+)"', page.text)[1]
        self.manage("edit", section="zones")
        self.signin(self.user,self.reader,self.password)
        for operation in ("edit","reset","disable","revoke"):
            self.post(self.admin,path,operation=operation,email=self.reader,access_version=version,
                      role="viewer",section="overview",scope="all",password=self.temp)
            self.assertIn("Access changed", self.admin.get("/Adex/admin?tab=access").text)
        self.assertEqual(self.user.get("/Adex/admin").status_code,200)
        self.assertEqual(self.user.get("/Adex/api/months").json["months"], ["2026-01"])
        self.assertEqual(self.user.get("/Adex/api/briefing?_section=overview").status_code,403)
        marker = self.user.head("/Adex/account")
        self.assertEqual(marker.status_code,200)
        self.assertEqual(marker.headers["X-Adex-View"],self.user.get("/Adex/api/revision").headers["X-Adex-View"])
        self.manage("revoke")
        self.assertTrue(self.user.head("/Adex/account").location.endswith("/login"))

    def test_role_transitions_and_protected_targets(self):
        self.create()
        self.manage("edit",role="admin",section="overview",scope="all")
        self.assertEqual(self.user.get("/Adex/api/months").status_code,401)
        self.signin(self.user,self.reader,self.password)
        self.assertEqual(self.user.get("/Adex/admin").status_code,200)
        peer = "peer@example.org"
        self.manage("add",peer,role="admin",section="overview",scope="all",password=self.temp)
        for target in (self.reader,self.email,peer):
            for op in ("edit","reset","disable","revoke","enable","invite"):
                with self.subTest(target=target,op=op):
                    self.post(self.user,"admin?tab=access",operation=op,email=target,role="viewer",
                              section="overview",scope="all",password=self.temp)
        self.assertEqual(self.user.get("/Adex/admin").status_code,200)
        self.assertEqual(self.admin.get("/Adex/admin?tab=activity").status_code,200)
        with closing(self.control.connect()) as db:
            self.assertEqual(db.execute("SELECT count(*) FROM owner").fetchone()[0],1)
            self.assertEqual(db.execute("SELECT count(*) FROM users WHERE role='admin'").fetchone()[0],3)
            self.assertEqual(db.execute("SELECT count(*) FROM disabled_viewers").fetchone()[0],0)
            self.assertTrue(self.control.journal.verify(db))
        self.manage("edit",role="viewer",section="overview",scope="selected",channel="Second")
        self.assertEqual(self.user.get("/Adex/api/months").status_code,401)
        self.signin(self.user,self.reader,self.password)
        self.assertEqual(self.user.get("/Adex/admin").status_code,403)
        self.assertEqual(self.user.get("/Adex/api/months").json["months"],["2026-02"])

    def test_journal_reset_logout(self):
        self.create()
        self.manage("reset",password=self.temp)
        self.assertEqual(self.user.get("/Adex/api/months").status_code,401)
        self.manage("reset","missing@example.org",password=self.temp)
        self.assertIn(b"rejected", self.admin.get("/Adex/admin?tab=activity&action=reset&export=csv").data)
        self.post(self.admin,"logout")
        with closing(self.control.connect()) as db:
            results = db.execute("SELECT outcome,target FROM activity WHERE action='reset' ORDER BY id").fetchall()
            self.assertEqual([tuple(r) for r in results],[("success",self.reader),("rejected","missing@example.org")])
            self.assertTrue(db.execute("SELECT 1 FROM activity WHERE action='sign_out'").fetchone())
            self.assertTrue(self.control.journal.verify(db))
            db.execute("UPDATE journal_head SET signature='inconsistent'")
            self.assertFalse(self.control.journal.verify(db))

    def test_recovery(self):
        result = self.post(self.admin,"account",operation="recovery",current=self.password)
        code = re.search(r"<code>(.*?)</code>",result.text)[1]
        response = self.signin(self.user,self.email,code,"1")
        self.assertTrue(response.location.endswith("/account"))
        self.assertEqual(self.admin.get("/Adex/admin").status_code,302)
        self.post(self.user,"account",operation="password",password=self.temp,confirm=self.temp)
        self.assertTrue(self.signin(self.admin,self.email,code,"1").location.endswith("/login"))
        self.signin(self.user,self.email,self.temp)
        self.assertEqual(self.user.get("/Adex/admin").status_code,200)

    def test_login_labels_without_placeholders(self):
        self.app.config["ADEX_MAIL"] = False
        login = self.user.get("/Adex/login")
        self.assertEqual(login.status_code, 200)
        self.assertIn(b'<label for="email">Email</label>', login.data)
        self.assertIn(b'<label for="password">Password</label>', login.data)
        self.assertNotIn(b'placeholder=', login.data)

    def test_ui_build_matches_login_menu_and_assets(self):
        from preview_8850.ui_version import ui_build, ui_release
        build = ui_build()
        for client, path in [(self.user, "login"), (self.admin, "admin"),
                             (self.admin, "account"), (self.admin, "")]:
            with self.subTest(path=path):
                page = client.get("/Adex/" + path)
                self.assertEqual(page.status_code, 200)
                self.assertIn('class="adex-version" data-env="Local"', page.text)
                self.assertEqual(page.text.count(f"Local &middot; v{ui_release()}</div>"), 1)
                self.assertNotIn(f"<code>{build}</code>", page.text)
                self.assertIn(f"adex-brand.css?v={build}", page.text)

    def test_login_head_does_not_consume_feedback_or_count_as_attempt(self):
        self.signin(self.user, self.email, self.temp)
        for _ in range(auth.MAX_PASSWORD_ATTEMPTS):
            self.assertEqual(self.user.head("/Adex/login").status_code, 200)
        self.assertEqual(self.user.get("/Adex/login").status_code, 401)
        with closing(self.control.connect()) as db:
            self.assertEqual(db.execute("SELECT count(*) FROM login_failures").fetchone()[0], 1)
        self.assertTrue(self.signin(self.user, self.email, self.password).location.endswith("/admin"))

    def test_back_to_account_after_logout_returns_to_sign_in(self):
        self.assertEqual(self.admin.head("/Adex/account").status_code, 200)
        self.post(self.admin, "logout")
        for path in ("account", "admin", ""):
            response = self.admin.get("/Adex/" + path, follow_redirects=True)
            self.assertEqual(response.request.path, "/Adex/login")
            self.assertIn('id="signin-button"', response.text)
            self.assertNotIn(self.email, response.text)
        self.assertEqual(self.admin.get("/Adex/api/months").status_code, 401)

    def test_incomplete_login_does_not_count_as_bad_password(self):
        for email, password in [("", self.temp), ("name@company", self.temp),
                                (self.email, ""), (self.email, "x" * 257)]:
            response = self.signin(self.user, email, password)
            self.assertEqual(response.status_code, 400)
            self.assertNotIn(self.temp, response.text)
        with closing(self.control.connect()) as db:
            self.assertEqual(db.execute("SELECT count(*) FROM login_failures").fetchone()[0], 0)

    def test_expired_login_form_allows_retry(self):
        response = self.user.post("/Adex/login", data={"csrf": "stale", "password": self.temp})
        self.assertEqual(response.status_code, 403)
        self.assertIn(b"This sign-in form has expired", response.data)
        self.assertNotIn(self.temp, response.text)
        self.assertNotIn('aria-invalid="true"', response.text)
        retry = self.post(self.user, "login", email=self.email, password=self.password)
        self.assertTrue(retry.location.endswith("/admin"))

    def test_throttled_login_uses_notice_without_field_errors(self):
        with closing(auth.connect(self.path/"accounts.sqlite3")) as db, db:
            db.executemany("INSERT INTO login_failures VALUES(?,?)",
                           [("127.0.0.1", time() - auth.LOGIN_WINDOW + 42)] * auth.MAX_PASSWORD_ATTEMPTS)
        response = self.signin(self.user, self.email, self.password)
        self.assertEqual(response.status_code, 429)
        self.assertTrue(0 < int(response.headers["Retry-After"]) <= 42)
        self.assertIn("Try again in a minute", response.text)
        self.assertIn("Too many sign-in attempts", response.text)
        self.assertNotIn('aria-invalid="true"', response.text)
        self.assertNotIn(self.password, response.text)
        with closing(self.control.connect()) as db, db:
            db.execute("UPDATE login_failures SET time=0")
        self.assertTrue(self.signin(self.user, self.email, self.password).location.endswith("/admin"))

    def test_mail_ui_hidden_when_disabled(self):
        self.app.config["ADEX_MAIL"] = False
        self.control.sender = None
        with self.user.session_transaction(path="/Adex/login") as session:
            session["mail_notice"] = "Old email notice"
        login = self.user.get("/Adex/login")
        self.assertEqual(login.status_code, 200)
        self.assertNotIn(b"Old email notice", login.data)
        self.assertNotIn(b"recovery", login.data.lower())
        self.assertNotIn(b"recovery", self.admin.get("/Adex/account").data.lower())
        self.assertEqual(self.post(self.admin, "account", operation="recovery", current=self.password).status_code, 400)
        self.assertEqual(self.signin(self.user, self.email, self.temp, "1").status_code, 400)
        self.signin(self.user, self.email, self.temp)
        failure = self.user.get("/Adex/login")
        self.assertEqual(failure.status_code, 401)
        self.assertIn(b"Check your email and password.", failure.data)
        self.assertEqual(failure.text.count('aria-invalid="true"'), 2)
        self.assertNotIn(b"recovery", failure.data.lower())
        self.manage("add", role="viewer", section="overview", password=self.temp)
        for page, hidden in [("access&new=1", b'name="invite"'),
                             ("access&edit=" + self.reader, b'value="invite"')]:
            response = self.admin.get("/Adex/admin?tab=" + page)
            self.assertEqual(response.status_code, 200)
            self.assertNotIn(hidden, response.data)

    def test_invite_and_recovery_email(self):
        self.assertIn(b'name="recovery"', self.user.get("/Adex/login").data)
        self.manage("add",role="viewer",section="overview",invite="1")
        code = self.mail[self.reader]
        self.assertTrue(self.signin(self.user,self.reader,code,"1").location.endswith("/account"))
        self.post(self.user,"account",operation="password",password=self.temp,confirm=self.temp)
        self.assertTrue(self.signin(self.user,self.reader,code,"1").location.endswith("/login"))
        with closing(self.control.connect()) as db,db:
            db.execute("UPDATE mail_limits SET expires=0")
        self.post(self.user,"account/request",email=self.reader)
        self.assertNotEqual(code,self.mail[self.reader])
        self.manage("disable")
        self.manage("enable")
        self.assertTrue(self.signin(self.user,self.reader,self.mail[self.reader],"1").location.endswith("/login"))
        with closing(self.control.connect()) as db:
            self.assertFalse(db.execute("SELECT 1 FROM activity WHERE instr(detail,?)",(code,)).fetchone())

    def test_rejected_actions_and_access(self):
        self.assertEqual(self.admin.post("/Adex/admin?tab=access",data={"operation":"add"}).status_code,403)
        self.manage("add",role="viewer",section="overview",scope="selected",channel="Missing",password=self.temp)
        with closing(self.control.connect()) as db:
            self.assertIsNone(db.execute("SELECT 1 FROM users WHERE username=?",(self.reader,)).fetchone())
        self.assertEqual(self.user.get("/Adex/admin?tab=activity&export=csv").status_code,302)
        self.assertEqual(self.user.get("/Adex/admin/workbooks/status").status_code,302)
        self.assertEqual(self.admin.get("/Adex/admin?tab=access&edit="+self.email).status_code,403)
        self.assertEqual(self.admin.get("/Adex/admin?tab=activity&start=invalid").status_code,400)
        self.assertEqual(self.admin.get("/Adex/admin?tab=activity&verify=1").status_code,200)
        self.assertEqual(self.admin.get("/Adex/admin?tab=system").status_code,404)
        self.assertNotIn("tab=system", self.admin.get("/Adex/admin").text)
        self.assertFalse((self.path/"admin.log").exists())
        with closing(self.control.connect()) as db:
            with closing(db.execute("SELECT 1 FROM activity WHERE action='request' AND outcome='denied' AND target='admin'")) as denied:
                self.assertIsNotNone(denied.fetchone())
            self.assertTrue(self.control.journal.verify(db))

    def test_owner_rate_card_workflow(self):
        from io import BytesIO
        template = self.admin.get("/Adex/admin/fct-rate-template")
        self.assertEqual(template.status_code, 200)
        for channel, expected in (("Unknown",0),("India TV",1)):
            body = template.data + f"2026-01,{channel},Central,10.25,Approved\r\n".encode()
            result = self.post(self.admin,"admin?tab=rates",operation="upload_fct_rates",
                               rate_card=(BytesIO(body),"test.csv"))
            self.assertEqual(result.status_code,303)
            screen = self.admin.get(result.location)
            self.assertEqual(screen.status_code,200)
            with closing(self.control.connect()) as db:
                self.assertEqual(db.execute("SELECT count(*) FROM government_fct_rates WHERE rate_paise=1025").fetchone()[0],expected)

    def test_shared_filter_fields(self):
        page = self.admin.get("/Adex/")
        self.assertEqual(page.status_code, 200)
        self.assertIn('id="openDates"', page.text)
        self.assertCountEqual(re.findall(r'data-field="([^"]+)"', page.text), [
            "channel", "zone", "advertiser", "master_agency", "genre", "sector",
            "category", "brand", "advertiser_group", "inhouse",
            "client_type", "sister_agency",
        ])

    def test_dashboard_gap_note_is_owner_only(self):
        def shows_gap_note(client):
            page = client.get("/Adex/")
            self.assertEqual(page.status_code, 200)
            self.assertIn('id="briefScope"', page.text)
            return 'data-show-gap-note' in page.text

        self.assertTrue(shows_gap_note(self.admin))
        for role in ("viewer", "admin"):
            with self.subTest(role=role):
                self.reader = role + "@example.org"
                self.user = self.app.test_client()
                self.create(role)
                self.assertFalse(shows_gap_note(self.user))

    def test_source_gaps_are_owner_only_and_refresh_after_publication(self):
        path = "/Adex/admin?tab=gaps"
        self.create()
        self.assertEqual(self.user.get(path).status_code, 403)
        self.assertEqual(self.admin.get(path).status_code, 200)
        with duckdb.connect() as db:
            db.sql("""SELECT *, date_trunc('month',air_date::DATE)::DATE AS report_month,
                       'North' AS zone, 'Buyer' AS advertiser FROM (VALUES
                       ('India TV','2025-01-01','2025W01',10), ('India TV','2025-01-03','2025W01',0),
                       ('Peer','2025-01-02','2025W01',15),
                       ('India TV','2026-01-01','2026W01',20), ('India TV','2026-01-02','2026W01',25),
                       ('India TV','2026-01-03','2026W01',30))
                       AS t(channel,air_date,year_week,airtime)""").write_parquet(str(self.path/"adex.parquet"))
        filtered = self.admin.get(path+"&channel=India+TV").get_data(as_text=True)
        self.assertIn("02 Jan 2025", filtered)
        self.assertIn("Between records", filtered)
        self.assertNotIn("Before first record", filtered)
        self.assertNotIn("After last record", filtered)
        def report(start, end):
            response = self.admin.get("/Adex/api/briefing",query_string={
                "_section":"overview", "channel":"India TV", "from":start, "to":end})
            self.assertEqual(response.status_code, 200, response.text[:250])
            return response.get_json()
        daily = report("2026-01-01", "2026-01-03")
        self.assertTrue(daily["comparable"])
        self.assertEqual(daily["missingDays"], {"India TV":[0,1]})
        self.assertEqual([p["prior"] for p in daily["points"]], [10, None, 0])
        one_day = report("2026-01-02", "2026-01-02")
        self.assertFalse(one_day["comparable"])
        self.assertEqual(one_day["periods"]["2025"]["unreported"], ["India TV"])
        self.assertEqual(report("2025-01-02","2025-01-02")["periods"]["2025"]["unreported"], ["India TV"])
        monthly = report("2026-01", "2026-01")
        self.assertEqual(monthly["points"][0]["recorded"], [3,2])
        self.assertEqual(monthly["points"][0]["prior"], 10)
        self.assertEqual(monthly["channels"], [["India TV",75,10]])

    def test_reporting_controls(self):
        self.create()
        def apply(tab,op,source,**kwargs):
            page = self.admin.get("/Adex/admin?tab="+tab)
            version = re.search('name="version" value="([^"]+)"',page.text)[1]
            response = self.post(self.admin,"admin?tab="+tab,operation=op,source=source,version=version,**kwargs)
            self.assertEqual(response.status_code,303)
        def names(client):
            return client.get("/Adex/api/options/channel").json["values"]
        apply("channels","save","Second",label="Peer")
        self.assertEqual(names(self.admin),["India TV","Peer"])
        apply("channels","archive","Second")
        self.assertEqual(names(self.admin),["India TV"])
        apply("channels","restore","Second")
        review = self.admin.get("/Adex/admin?tab=channels&edit=Second&target=India+TV")
        self.assertIn("161 seconds",review.text)
        apply("channels","merge","Second",target="India TV")
        self.assertEqual(names(self.admin),["India TV"])
        self.assertEqual(self.admin.get("/Adex/api/months?channel=India+TV").json["months"],["2026-01","2026-02"])
        self.assertEqual(self.user.get("/Adex/api/months").json["months"],["2026-01"])
        apply("channels","undo","Second")
        self.assertEqual(names(self.admin),["India TV","Peer"])
        apply("dates","hide","2026-02-01")
        self.assertEqual(names(self.admin),["India TV"])
        self.assertEqual(list(self.admin.get("/Adex/api/months").json["calendar"]),["2026-01-01"])
        apply("dates","show","2026-02-01")
        self.assertEqual(names(self.admin),["India TV","Peer"])
        apply("dates","delay","")
        self.assertIn("Through yesterday",self.admin.get("/Adex/admin?tab=dates").text)
        self.assertEqual(names(self.user),["India TV"])
        apply("dates","immediate","")
        self.assertEqual(self.user.get("/Adex/admin?tab=dates").status_code,403)

    def test_archive_visibility(self):
        queue = self.control.uploads
        job = dict(id="a"*32,actor=self.email,state="published",tracked=True,name="second.xlsx")
        queue.jobs.append(job)
        queue.manage_file(job["id"],"archive",self.email,job["id"])
        self.assertEqual(queue.visible_totals()["seconds"],145)
        self.assertEqual(self.admin.get("/Adex/api/options/channel").json["values"],["India TV"])
        self.assertEqual(list(self.admin.get("/Adex/api/months").json["calendar"]),["2026-01-01"])
        queue.manage_file(job["id"],"unarchive",self.email,job["id"])
        self.assertEqual(queue.visible_totals()["seconds"],161)
        self.assertEqual(self.admin.get("/Adex/api/options/channel").json["values"],["India TV","Second"])

    def test_legacy_archive_with_new_upload_and_restricted_viewer(self):
        self.create()
        queue = self.control.uploads
        legacy = dict(id="b"*32,actor=self.email,state="published",name="legacy.xlsx",rows=1,
                      added=1,seconds=145,added_seconds=145,channels=1,start="2026-01-01",end="2026-01-01")
        newer = dict(id="a"*32,actor=self.email,state="published",name="new.xlsx",tracked=True,added=1)
        queue.jobs.extend([newer,legacy])
        queue.manage_file(legacy["id"],"archive",self.email,newer["id"])
        self.assertEqual(queue.visible_totals()["seconds"],16)
        self.assertEqual(self.admin.get("/Adex/api/options/channel").json["values"],["Second"])
        self.assertIn("No reporting data available",self.user.get("/Adex/").text)
        self.assertEqual(self.user.get("/Adex/api/months").json["calendar"],{})
        queue.manage_file(legacy["id"],"unarchive",self.email,newer["id"])
        self.assertEqual(queue.visible_totals()["seconds"],161)
        self.assertEqual(self.user.get("/Adex/api/options/channel").json["values"],["India TV"])
        self.manage("edit",role="viewer",section="overview",scope="selected",channel="Second")
        self.assertEqual(self.user.get("/Adex/api/months").status_code,401)
        self.signin(self.user,self.reader,self.password)
        self.assertIn("data-default-channels='[]'",self.user.get("/Adex/").text)
        self.assertEqual(self.user.get("/Adex/api/options/channel").json["values"],["Second"])

    def test_legacy_only_archive_round_trip(self):
        from workbook_admin import Uploads
        path = self.control.uploads.snapshot
        with duckdb.connect() as db:
            db.read_parquet(str(path)).project("* EXCLUDE(adex_batch)").write_parquet(str(path.with_suffix(".new")))
        path.with_suffix(".new").replace(path)
        queue = self.control.uploads
        job = dict(id="b"*32,actor=self.email,state="published",name="legacy.xlsx",
                   added=2,added_seconds=161,**queue.published)
        queue.jobs.append(job)
        queue.manage_file(job["id"],"archive",self.email,job["id"])
        self.assertEqual(Uploads(self.path).visible_totals()["rows"],0)
        self.assertEqual(self.admin.get("/Adex/api/months").json,dict(months=[],calendar={}))
        self.assertIn("No reporting data available",self.admin.get("/Adex/").text)
        queue.manage_file(job["id"],"unarchive",self.email,job["id"])
        self.assertEqual(Uploads(self.path).visible_totals()["rows"],2)
        self.assertEqual(self.admin.get("/Adex/api/months").json["months"],["2026-01","2026-02"])
        job["seconds"] += 1
        queue.persist()
        with self.assertRaises(ValueError):
            Uploads(self.path).manage_file(job["id"],"archive",self.email,job["id"])

    def test_shared_account_revocation(self):
        with closing(self.remote()) as remote,remote:
            remote.executescript("""CREATE TABLE users(id,password,role,active,must_change,username);
                 CREATE TABLE user_profiles(user_id,company_name);
                 CREATE TABLE email_accounts(user_id,email,verified);""")
            remote.execute("INSERT INTO users VALUES(1,?,'viewer',1,0,'Synthetic user')",(generate_password_hash(self.temp),))
        self.assertIn("Synthetic user",self.admin.get("/Adex/admin?tab=access&new=1").text)
        self.manage("add",role="viewer",section="overview",shared="1",revenue_id="1")
        self.signin(self.user,self.reader,self.temp)
        self.assertEqual(self.user.get("/Adex/api/months").status_code,200)
        with closing(self.remote()) as remote,remote:
            remote.execute("UPDATE users SET active=0")
        self.assertEqual(self.user.get("/Adex/api/months").status_code,401)
        self.assertTrue(self.signin(self.user,self.reader,self.temp).location.endswith("/login"))

    def test_linked_viewer_is_owner_managed(self):
        self.create("admin")
        linked = "linked@example.org"
        self.manage("add",linked,role="viewer",section="overview",password=self.temp)
        with closing(self.control.connect()) as db, db:
            db.execute("UPDATE account_settings SET revenue_id=12 WHERE username=?", (linked,))
        edit = "/Adex/admin?tab=access&edit="+linked
        self.assertEqual(self.user.get(edit).status_code,403)
        self.assertEqual(self.admin.get(edit).status_code,200)
        self.post(self.user,"admin?tab=access",operation="disable",email=linked)
        with closing(self.control.connect()) as db:
            self.assertIsNone(db.execute("SELECT 1 FROM disabled_viewers WHERE username=?", (linked,)).fetchone())

    def test_chunked_workbook_transfer(self):
        from io import BytesIO
        from unittest.mock import patch
        from workbook_admin import LIMIT, PART_SIZE

        self.create("admin")
        route = "admin/workbooks"
        start = dict(operation="upload_begin", name="data.xlsx", size=6)
        self.assertEqual(self.admin.post("/Adex/" + route, data=start).status_code, 403)
        for fields in ({"size": 0}, {"size": LIMIT + 1}, {"name": "data.xls"}):
            self.assertEqual(self.post(self.user, route, **(start | fields)).status_code, 400)
        result = self.post(self.user, route, **start).json
        self.assertEqual(result["partSize"], PART_SIZE)
        key = result["transfer"]

        def send(action, **fields):
            return self.post(self.user, route, transfer=key, operation="upload_" + action, **fields)

        def part(offset, data):
            return send("part", offset=offset, part=(BytesIO(data), "blob"))

        self.assertEqual(self.post(self.admin, route, operation="upload_cancel", transfer=key).status_code, 400)
        self.assertEqual(part(1, b"b").status_code, 400)
        self.assertEqual(part(0, b"").status_code, 400)
        for _ in range(2):
            self.assertEqual(part(0, b"abc").json, {"received": 3})
        self.assertEqual(part(0, b"xyz").status_code, 400)
        self.assertEqual(part(3, b"defg").status_code, 400)
        self.assertEqual(send("finish").status_code, 400)
        self.assertEqual(part(3, b"def").json, {"received": 6})
        captured = []
        def capture(file, actor, references):
            self.assertEqual(set(references), {"zone", "barc"})
            captured.append((file.filename, file.read(), actor))
        with patch.object(self.control.uploads, "start", side_effect=capture):
            self.assertEqual(send("finish").json["review"], "/Adex/admin")
            self.assertEqual(send("finish").status_code, 400)
        self.assertEqual(captured, [("data.xlsx", b"abcdef", self.reader)])
        key = self.post(self.user, route, **(start | {"size": LIMIT})).json["transfer"]
        oversized = part(0, b"x" * (PART_SIZE + 1))
        # Werkzeug backs large test requests with a temporary file.
        oversized.request.input_stream.close()
        self.assertEqual(oversized.status_code, 400)
        self.assertTrue(send("cancel").json["cancelled"])
        self.assertEqual(part(0, b"abc").status_code, 400)

    def test_private_reference_setup_and_replacement(self):
        from io import BytesIO
        from openpyxl import Workbook
        from preview_8850.reference_workbooks import REFERENCES, REFERENCE_LIMIT

        self.create("admin")
        queue = self.control.uploads
        self.assertFalse(queue.lookups.exists())
        route = "admin/workbooks"

        def post(client, op, **fields):
            return self.post(client, route, operation="upload_" + op, **fields)

        def check(client, kind, data):
            started = post(client, "begin", name="changed.xlsx", size=len(data), reference=kind)
            key = started.json["transfer"]
            response = post(client, "part", transfer=key, offset=0, part=(BytesIO(data), "blob"))
            self.assertEqual(response.json["received"], len(data))
            self.assertEqual(post(client, "apply", transfer=key).status_code, 400)
            return key, post(client, "finish", transfer=key)

        def sample(kind, value="North"):
            book = Workbook()
            sheet = book.active
            if kind == "zone":
                sheet.title = "Inhouse"
                sheet.append(["Adv","Zone","Corporate/SME/Retail/GOVT","Master Agency","Sister Agency",
                              None,None,"ChannelxAdvertiser","Status"])
                sheet.append(["Sample", value, "SME","Master","Sister",None,None,"TVSample","No"])
            else:
                sheet.title = "List"
                sheet.append(["BARC Channel","Channel Language","Network","Language","Genre","State / Region"])
                sheet.append(["India TV","Hindi","Network","Hindi","News","India"])
            data = BytesIO()
            book.save(data)
            return data.getvalue()

        before = queue.snapshot.read_bytes()
        self.assertIn('id="file"', self.admin.get("/Adex/admin").text)
        for extra in ({"reference":"../bad"}, {"reference":"zone","size":REFERENCE_LIMIT+1}):
            self.assertEqual(post(self.admin, "begin", **({"name":"a.xlsx","size":9} | extra)).status_code, 400)
        self.assertEqual(check(self.admin, "barc", b"bad")[1].status_code, 400)
        first = sample("zone")
        self.assertEqual(check(self.admin, "barc", first)[1].status_code, 400)
        key, checked = check(self.admin, "zone", first)
        self.assertFalse(checked.json["replacing"])
        self.assertEqual(post(self.user, "apply", transfer=key).status_code, 400)
        self.assertEqual(post(self.admin, "apply", transfer=key).status_code, 200)
        self.assertEqual(post(self.admin, "apply", transfer=key).status_code, 400)
        self.assertEqual(check(self.admin, "zone", first)[1].status_code, 400)
        key, checked = check(self.user, "barc", sample("barc"))
        self.assertEqual(post(self.user, "apply", transfer=key).status_code, 200)
        self.assertIn('id="file"', self.user.get("/Adex/admin").text)
        old_key, _ = check(self.admin, "zone", sample("zone","East"))
        revised = sample("zone","West")
        new_key, checked = check(self.user, "zone", revised)
        self.assertTrue(checked.json["replacing"])
        self.assertEqual(post(self.user, "apply", transfer=new_key).status_code, 200)
        self.assertEqual(post(self.admin, "apply", transfer=old_key).status_code, 400)
        target = queue.lookups / REFERENCES["zone"]
        self.assertEqual(target.read_bytes(), revised)
        self.assertEqual(target.with_suffix(".previous.xlsx").read_bytes(), first)
        self.assertEqual(before, queue.snapshot.read_bytes())
        self.assertIsNone(queue.current)
        with closing(self.control.connect()) as db:
            self.assertEqual(db.execute("SELECT count(*) FROM activity WHERE action='reference_saved'").fetchone()[0], 3)
            self.assertTrue(self.control.journal.verify(db))

        # The exact same export can produce a correction after a reference update.
        from check_workbook_admin import workbook
        from workbook_admin import totals
        queue.snapshot.rename(self.path / "fixture.parquet")
        with duckdb.connect() as db:
            queue.published = totals(db, queue.snapshot)
        export = workbook([(1, 10)]).read()
        published = []
        queue.on_publish = lambda: published.append(queue.current["state"])

        def upload_daily():
            response = self.post(self.admin, route, operation="upload", workbook=(BytesIO(export), "daily.xlsx"))
            self.assertEqual(response.status_code, 303)
            deadline = monotonic() + 30
            while queue.current["state"] == "checking" and monotonic() < deadline:
                sleep(.05)
            # The final state is set just before the audit transaction closes.
            with queue.lock:
                self.assertEqual(queue.current["state"], "review", queue.current)

        pending, _ = check(self.admin, "zone", first)
        upload_daily()
        self.assertEqual(post(self.admin, "apply", transfer=pending).status_code, 400)
        queue.finish(queue.current["id"], "publish", self.email)
        pending, _ = check(self.admin, "zone", first)
        self.assertEqual(post(self.admin, "apply", transfer=pending).status_code, 200)
        upload_daily()
        self.assertEqual((queue.current["updated"], queue.current["added"]), (1, 0))
        self.assertEqual(queue.published["seconds"], 10)
        self.assertEqual(published, ["published"])

    def test_workbook_handover_and_role_changes(self):
        from check_workbook_admin import workbook
        from workbook_admin import totals

        self.create("admin")
        queue = self.control.uploads
        queue.snapshot.rename(self.path / "fixture.parquet")
        with duckdb.connect() as db:
            queue.published = totals(db, queue.snapshot)

        def submit(spots):
            result = self.post(self.admin, "admin/workbooks", operation="upload", workbook=workbook(spots))
            self.assertEqual(result.status_code, 303)
            deadline = monotonic() + 90
            while queue.current["state"] == "checking" and monotonic() < deadline:
                sleep(.1)
            self.assertEqual(queue.current["state"], "review", queue.current)
            return queue.current["id"]

        def decide(key, operation, **params):
            return self.post(self.user, "admin/workbooks", operation=operation, id=key, **params)

        first = submit([(1,10),(1,20),(2,30)])
        self.assertEqual(self.user.get("/Adex/admin/workbooks/status").json["state"], "review")
        self.assertEqual(decide(first,"publish").status_code,303)
        self.assertEqual(queue.current["decided_by"], self.reader)
        self.assertEqual(queue.published["seconds"],60)
        second = submit([(1,10),(2,35)])
        screen = self.user.get("/Adex/admin").text
        self.assertIn('id="replaceDecision"',screen)
        self.assertIn('value="publish"',screen)
        self.assertIn(self.email,screen)
        for action in ("file","changes"):
            response = self.user.get(f"/Adex/admin/workbooks/{second}/{action}")
            self.assertEqual(response.status_code,200)
            response.close()
        decide(second,"replace")
        self.assertEqual(queue.current["state"],"review")
        decide(second,"replace",complete="yes")
        self.assertEqual(queue.published["seconds"],45)
        self.assertEqual(queue.current["actor"],self.email)
        self.assertEqual(queue.current["decided_by"],self.reader)
        version = next(queue.backups())["id"]
        decide(second,"restore",version=version)
        self.assertEqual(queue.published["seconds"],60)
        self.manage("edit",role="viewer",section="overview",scope="all")
        self.signin(self.user,self.reader,self.password)
        current = queue.current["id"]
        for action in ("file","changes"):
            self.assertEqual(self.user.get(f"/Adex/admin/workbooks/{second}/{action}").status_code,403)
        for op in ("upload","upload_begin","upload_part","upload_finish","upload_cancel","upload_apply",
                   "discard","publish","replace","restore","archive","unarchive","unpublish","delete_file"):
            self.assertEqual(decide(current,op,complete="yes",version=version).status_code,403)
        self.assertEqual(queue.current["id"],current)


if __name__=="__main__":
    main()
