"""Loopback-only Adex dashboard backed by a replaceable Parquet snapshot."""

import argparse
import importlib.util
from contextlib import closing
from datetime import datetime, timedelta, timezone
from pathlib import Path
import re
import secrets
import subprocess
import sys
from threading import Lock
from time import time

import duckdb
from flask import Flask, abort, g, jsonify, redirect, render_template, request, send_file, session, url_for
from waitress import serve
from werkzeug.security import check_password_hash, generate_password_hash

from import_data import FIELDS, LABELS, ROOT, SNAPSHOT, WORKBOOK

YT_ROOT = ROOT.parent / "Yt Dash"
sys.path.insert(0, str(YT_ROOT))
spec = importlib.util.spec_from_file_location("veto_yt_auth", YT_ROOT / "app.py")
auth = importlib.util.module_from_spec(spec)
spec.loader.exec_module(auth)
sys.path.remove(str(YT_ROOT))

DIMENSIONS = dict(zip(("sheet", *FIELDS), ("Calendar sheet", *LABELS)))
FILTER_GROUPS = {
    "Period": ("sheet", "month_year", "fy", "quarter"),
    "Channel & market": ("channel", "network", "genre", "genre_new", "language", "zone"),
    "Advertiser & agency": ("advertiser", "advertiser_group", "brand", "sector", "category",
                           "client_type", "master_agency", "sister_agency"),
    "Placement details": ("description", "promo_category", "promo_network", "notes",
                          "length_seconds", "con", "inhouse"),
}
MONTH = re.compile(r"\d{4}-(?:0[1-9]|1[0-2])")
CLIENT_SQL = """CASE WHEN lower(trim(advertiser)) NOT IN
    ('', '-', 'na', 'n.a', 'n/a', '#n/a', 'unknown', 'null')
    THEN lower(trim(advertiser)) END"""
ZONE_SQL = """CASE lower(trim(coalesce(zone,'')))
    WHEN 'north' THEN 'North' WHEN 'south' THEN 'South'
    WHEN 'east' THEN 'East' WHEN 'west' THEN 'West'
    WHEN 'govt' THEN 'GOVT' WHEN '' THEN 'Unassigned'
    WHEN '-' THEN 'Unassigned' WHEN 'na' THEN 'Unassigned'
    WHEN 'n.a' THEN 'Unassigned' WHEN 'n/a' THEN 'Unassigned'
    WHEN '#n/a' THEN 'Unassigned' WHEN 'unknown' THEN 'Unassigned'
    WHEN 'null' THEN 'Unassigned' ELSE trim(zone) END"""
DIMENSION_SQL = {
    "zone": ZONE_SQL,
    "client_type": """CASE WHEN upper(trim(client_type)) IN ('CORPORATE','SME','RETAIL','GOVT')
                       THEN upper(trim(client_type)) ELSE client_type END""",
    "master_agency": "CASE WHEN lower(trim(master_agency))='direct' THEN 'Direct' ELSE master_agency END",
}


def bootstrap_admin(database, seed):
    with closing(auth.connect(database)) as db, db:
        if db.execute("SELECT 1 FROM users WHERE role='admin'").fetchone():
            return
        with closing(auth.connect(seed)) as source:
            row = source.execute(
                "SELECT username,password FROM users WHERE username=? AND role='admin'",
                (auth.SUPER_ADMIN_EMAIL,),
            ).fetchone()
        if row is None:
            raise RuntimeError("The existing Veto super-admin account is required for initial setup.")
        db.execute("INSERT INTO users VALUES (?, ?, 'admin')", tuple(row))


def filter_scope(params, skip=None):
    conditions, values = [], []
    for name in DIMENSIONS:
        options = params.getlist(name)
        if name == skip or not options:
            continue
        if len(options) > 300:
            abort(400, "Choose at most 300 values per filter.")
        column = DIMENSION_SQL.get(name, name)
        conditions.append(f"coalesce({column}, '') IN (SELECT unnest(?))")
        values.append(options)
    for name, operator in (("from", ">="), ("to", "<=")):
        month = params.get(name, "")
        if month:
            if not MONTH.fullmatch(month):
                abort(400, "Invalid report month.")
            conditions.append(f"report_month {operator} CAST(? AS DATE)")
            values.append(month + "-01")
    if params.get("from") and params.get("to") and params["from"] > params["to"]:
        abort(400, "The start month must come before the end month.")
    return (" WHERE " + " AND ".join(conditions) if conditions else ""), values


def create_app(directory=ROOT / "instance", snapshot=SNAPSHOT, seed=None):
    directory = Path(directory)
    snapshot = Path(snapshot)
    database, secret = auth.initialize(directory)
    if seed is not None:
        bootstrap_admin(database, seed)
    app = Flask(__name__)
    app.config.update(
        SECRET_KEY=secret, SESSION_COOKIE_NAME="adex_session", SESSION_COOKIE_HTTPONLY=True,
        SESSION_COOKIE_SAMESITE="Strict", TRUSTED_HOSTS=["localhost", "127.0.0.1"],
        MAX_CONTENT_LENGTH=32 * 1024,
    )
    import_lock = Lock()
    import_process = None

    @app.before_request
    def session_context():
        if request.endpoint in {"static", "veto_logo"}:
            return
        g.db = auth.connect(database)
        token = session.get("token")
        g.user = g.db.execute(
            "SELECT u.username,u.role " + auth.ACTIVE_SESSION,
            (auth.digest(token), time(), 0),
        ).fetchone() if token else None
        if request.method == "POST":
            supplied = request.form.get("csrf", "").encode()
            expected = session.get("csrf", "").encode()
            if not expected or not secrets.compare_digest(supplied, expected):
                abort(403)

    @app.teardown_appcontext
    def close_db(_error):
        if "db" in g:
            g.db.close()

    @app.after_request
    def security_headers(response):
        response.headers["Content-Security-Policy"] = (
            "default-src 'self'; script-src 'self'; style-src 'self'; "
            "frame-ancestors 'none'; base-uri 'none'; form-action 'self'"
        )
        response.headers["X-Content-Type-Options"] = "nosniff"
        response.headers["Referrer-Policy"] = "no-referrer"
        if request.endpoint not in {"static", "veto_logo"}:
            response.headers["Cache-Control"] = "no-store"
        return response

    @app.route("/login", methods=["GET", "POST"])
    def login():
        if g.user:
            return redirect(url_for("overview"))
        error, status = "", 200
        if request.method == "POST":
            email = auth.normalize_email(request.form.get("email", ""))
            password = request.form.get("password", "")
            now = time()
            client = request.remote_addr or "local"
            with g.db:
                g.db.execute("DELETE FROM login_failures WHERE time<?", (now - auth.LOGIN_WINDOW,))
                attempts = g.db.execute("SELECT count(*) FROM login_failures WHERE client=?", (client,)).fetchone()[0]
                if attempts >= auth.MAX_PASSWORD_ATTEMPTS:
                    error, status = "Too many attempts. Try again in 15 minutes.", 429
                else:
                    row = g.db.execute("""
                        SELECT * FROM users u WHERE username=? AND NOT EXISTS (
                            SELECT 1 FROM disabled_viewers d WHERE d.username=u.username)
                    """, (email,)).fetchone()
                    if row and len(password) <= auth.MAX_PASSWORD_LENGTH and check_password_hash(row["password"], password):
                        token = secrets.token_urlsafe(32)
                        g.db.execute("DELETE FROM sessions WHERE expires<=?", (now,))
                        g.db.execute("DELETE FROM login_failures WHERE client=?", (client,))
                        g.db.execute("INSERT INTO sessions VALUES (?, ?, ?)",
                                     (auth.digest(token), email, now + auth.SESSION_SECONDS))
                        auth.audit(g.db, email, "sign_in")
                        session.clear()
                        session.update(token=token, csrf=secrets.token_urlsafe(32))
                        return redirect(url_for("overview"))
                    g.db.execute("INSERT INTO login_failures VALUES (?, ?)", (client, now))
                    error, status = "Check your email and password.", 401
        return render_template("login.html", error=error, email=request.form.get("email", "")[:254],
                               csrf=session.setdefault("csrf", secrets.token_urlsafe(32))), status

    @app.get("/assets/veto-logo.png")
    def veto_logo():
        return send_file(ROOT.parent / "RevenueLive" / "static" / "veto-logo.png", mimetype="image/png")

    @app.post("/logout")
    @auth.require_login
    def logout():
        with g.db:
            g.db.execute("DELETE FROM sessions WHERE token=?", (auth.digest(session["token"]),))
        session.clear()
        return redirect(url_for("login"))

    @app.get("/")
    @auth.require_login
    def overview():
        return render_template("overview.html", dimensions=DIMENSIONS, filter_groups=FILTER_GROUPS,
                               csrf=session["csrf"])

    @app.get("/health")
    def health():
        return jsonify(status="running")

    @app.get("/api/revision")
    @auth.require_login
    def revision():
        return jsonify(revision=str(snapshot.stat().st_mtime_ns) if snapshot.is_file() else None)

    @app.get("/api/months")
    @auth.require_login
    def months():
        if not snapshot.is_file():
            return jsonify(months=[])
        with duckdb.connect(config={"threads": 2}) as db:
            available = db.execute("""
                SELECT DISTINCT strftime(report_month, '%Y-%m')
                FROM read_parquet(?) WHERE report_month IS NOT NULL ORDER BY 1
            """, [str(snapshot)]).fetchall()
        return jsonify(months=[month for (month,) in available])

    @app.get("/api/report")
    @auth.require_login
    def report():
        if not snapshot.is_file():
            return jsonify(error="The first workbook import is still pending."), 503
        revision_id = str(snapshot.stat().st_mtime_ns)
        where, args = filter_scope(request.args)
        where += (" AND " if where else " WHERE ") + "nullif(trim(channel), '') IS NOT NULL"
        with duckdb.connect(config={"threads": 2}) as db:
            rows = db.execute(f"""
                WITH scoped AS (
                    SELECT trim(channel) AS channel, airtime, report_month,
                           {CLIENT_SQL} AS client
                    FROM read_parquet(?) {where}
                )
                SELECT grouping(channel) AS market, channel, coalesce(sum(airtime), 0),
                       count(DISTINCT client), count(*), strftime(max(report_month), '%Y-%m')
                FROM scoped GROUP BY GROUPING SETS ((), (channel))
                ORDER BY market DESC, 3 DESC, lower(channel), channel
            """, [str(snapshot), *args]).fetchall()
        _, _, market_seconds, market_clients, records, through = rows[0]
        channels = [{
            "channel": channel, "fct_seconds": seconds,
            "fct_share": 100 * seconds / market_seconds if market_seconds else None,
            "clients": clients, "missed": market_clients - clients,
        } for _, channel, seconds, clients, _, _ in rows[1:]]
        return jsonify(market_seconds=market_seconds, market_clients=market_clients,
                       records=records, through=through, channels=channels, revision=revision_id)

    @app.get("/api/zones")
    @auth.require_login
    def zones():
        if not snapshot.is_file():
            return jsonify(error="The first workbook import is still pending."), 503
        where, args = filter_scope(request.args)
        with duckdb.connect(config={"threads": 2}) as db:
            rows = db.execute(f"""
                WITH scoped AS (
                    SELECT {ZONE_SQL} AS region,
                           nullif(trim(channel),'') AS channel, airtime, {CLIENT_SQL} AS client
                    FROM read_parquet(?) {where}
                )
                SELECT grouping(region), region, coalesce(sum(airtime),0),
                       count(DISTINCT client), count(DISTINCT channel), count(*)
                FROM scoped WHERE channel IS NOT NULL
                GROUP BY GROUPING SETS ((),(region))
                ORDER BY 1 DESC, 3 DESC, region
            """, [str(snapshot), *args]).fetchall()
        _, _, total, clients, channels, records = rows[0]
        return jsonify(seconds=total, clients=clients, channels=channels, records=records, zones=[
            {"name": name, "seconds": seconds, "share": seconds / total if total else None,
             "clients": advertisers, "channels": feeds, "records": count}
            for _, name, seconds, advertisers, feeds, count in rows[1:]
        ])

    @app.get("/api/compare")
    @auth.require_login
    def compare():
        if not snapshot.is_file():
            return jsonify(error="The first workbook import is still pending."), 503
        start, end = request.args.get("from", ""), request.args.get("to", "")
        if not MONTH.fullmatch(start) or not MONTH.fullmatch(end) or start > end:
            return jsonify(error="Choose a valid month range to compare."), 400
        base, through = int(start[:4]), int(end[:4])
        if base < 1900 or through - base > 2:
            return jsonify(error="Choose a comparison window of up to three calendar years."), 400
        years = request.args.getlist("year")
        if any(not re.fullmatch(r"[0-9]{4}", year) or not 1900 <= int(year) < base for year in years):
            return jsonify(error="Comparison years must precede the selected period."), 400
        years = [base, *sorted({int(year) for year in years}, reverse=True)]
        if len(years) > 5:
            return jsonify(error="Choose up to four historical years."), 400
        starts = [f"{year:04d}{start[4:]}-01" for year in years]
        ends = [f"{year + through - base:04d}{end[4:]}-01" for year in years]
        params = request.args.copy()
        for field in ("from", "to", "sheet", "month_year", "fy"):
            params.poplist(field)
        where, args = filter_scope(params)
        with duckdb.connect(config={"threads": 2}) as db:
            available = {row[0] for row in db.execute(
                "SELECT DISTINCT report_month FROM read_parquet(?)", [str(snapshot)]
            ).fetchall()}
            rows = db.execute(f"""
                WITH periods AS (
                    SELECT unnest(?) AS period, CAST(unnest(?) AS DATE) AS start_month,
                           CAST(unnest(?) AS DATE) AS end_month
                ), scoped AS (
                    SELECT report_month, trim(channel) AS channel, airtime, {CLIENT_SQL} AS client
                    FROM read_parquet(?) {where}
                )
                SELECT period, grouping(channel), channel, coalesce(sum(airtime),0),
                       count(DISTINCT client), count(*)
                FROM periods JOIN scoped ON report_month BETWEEN start_month AND end_month
                WHERE nullif(channel,'') IS NOT NULL
                GROUP BY GROUPING SETS ((period),(period,channel))
            """, [years, starts, ends, str(snapshot), *args]).fetchall()
        market = {year: (seconds, clients, records) for year, total, _, seconds, clients, records in rows if total}
        channels = {}
        for year, total, channel, seconds, clients, _ in rows:
            if not total:
                channels.setdefault(channel, {})[year] = {"seconds": seconds, "clients": clients}
        periods = []
        for year, first, last in zip(years, starts, ends):
            begin, finish = datetime.fromisoformat(first).date(), datetime.fromisoformat(last).date()
            expected = (finish.year - begin.year) * 12 + finish.month - begin.month + 1
            covered = sum(begin <= month <= finish for month in available if month)
            seconds, clients, records = market.get(year, (0, 0, 0))
            periods.append({"year": year, "from": first[:7], "to": last[:7], "covered": covered,
                            "expected": expected, "seconds": seconds if covered else None,
                            "clients": clients if covered else None, "records": records if covered else None})
        return jsonify(periods=periods, channels=channels)

    @app.get("/api/options/<field>")
    @auth.require_login
    def options(field):
        if field not in DIMENSIONS:
            abort(404)
        if not snapshot.is_file():
            return jsonify(error="The first workbook import is still pending."), 503
        where, args = filter_scope(request.args, skip=field)
        query = request.args.get("q", "").strip()[:200]
        order = request.args.get("sort", "asc")
        if order not in {"asc", "desc"}:
            abort(400)
        offset = request.args.get("offset", 0, type=int)
        if not 0 <= offset <= 500000:
            abort(400)
        column = DIMENSION_SQL.get(field, field)
        where += (" AND " if where else " WHERE ") + f"contains(lower(coalesce({column}, '')), lower(?))"
        with duckdb.connect(config={"threads": 2}) as db:
            rows = db.execute(f"""
                SELECT DISTINCT coalesce({column}, '') AS label
                FROM read_parquet(?) {where}
                ORDER BY lower(label) {order}, label {order} LIMIT 101 OFFSET ?
            """, [str(snapshot), *args, query, offset]).fetchall()
        return jsonify(values=[row[0] for row in rows[:100]], more=len(rows) > 100)

    @app.route("/admin", methods=["GET", "POST"])
    @auth.require_admin
    def admin():
        nonlocal import_process
        message = ""
        if request.method == "POST":
            op = request.form.get("operation")
            email = auth.normalize_email(request.form.get("email", ""))
            password = request.form.get("password", "")
            if op == "refresh":
                with import_lock:
                    if import_process is not None and import_process.poll() is None:
                        message = "A refresh is already running."
                    else:
                        with (directory / "import.log").open("a", encoding="utf-8") as log:
                            import_process = subprocess.Popen(
                                [sys.executable, "-u", str(ROOT / "import_data.py")],
                                stdout=log, stderr=subprocess.STDOUT, cwd=ROOT,
                                creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0),
                            )
                        message = "Refresh started. The dashboard will use the new snapshot after validation."
            elif auth.valid_email(email) and op in {"add", "reset", "disable", "enable"}:
                with g.db:
                    account = g.db.execute("SELECT role FROM users WHERE username=?", (email,)).fetchone()
                    if op == "add" and account is None and 8 <= len(password) <= auth.MAX_PASSWORD_LENGTH:
                        g.db.execute("INSERT INTO users VALUES (?, ?, 'viewer')", (email, generate_password_hash(password)))
                        message = "Viewer created."
                    elif op == "reset" and account and (account["role"] == "viewer" or email == g.user["username"]) and 8 <= len(password) <= auth.MAX_PASSWORD_LENGTH:
                        g.db.execute("UPDATE users SET password=? WHERE username=?", (generate_password_hash(password), email))
                        g.db.execute("DELETE FROM sessions WHERE username=?", (email,))
                        message = "Password updated. Previous sessions were signed out."
                    elif op in {"disable", "enable"} and account and account["role"] == "viewer":
                        if op == "disable":
                            g.db.execute("INSERT OR IGNORE INTO disabled_viewers VALUES (?)", (email,))
                            g.db.execute("DELETE FROM sessions WHERE username=?", (email,))
                        else:
                            g.db.execute("DELETE FROM disabled_viewers WHERE username=?", (email,))
                        message = "Viewer access updated."
                    else:
                        message = "Check the email, account role, and password length."
                    auth.audit(g.db, g.user["username"], f"adex_{op}")
            else:
                message = "Check the account email and requested action."
        accounts = g.db.execute("""
            SELECT username,role,username IN (SELECT username FROM disabled_viewers) AS disabled
            FROM users ORDER BY role,username
        """).fetchall()
        imported = snapshot.stat().st_mtime if snapshot.is_file() else None
        timestamp = datetime.fromtimestamp(imported, timezone(timedelta(hours=5, minutes=30))).strftime("%d %b %Y, %H:%M IST") if imported else ""
        return render_template("admin.html", csrf=session["csrf"], accounts=accounts, message=message,
                               timestamp=timestamp, import_status=None if import_process is None else import_process.poll())

    return app


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--port", type=int, default=8842)
    args = parser.parse_args()
    serve(create_app(seed=YT_ROOT / "instance" / "accounts.sqlite3"), host="127.0.0.1", port=args.port, threads=4)
