"""Loopback-only Adex dashboard backed by a replaceable Parquet snapshot."""

import argparse
import importlib.util
from contextlib import closing
from datetime import datetime, timedelta, timezone
from gzip import compress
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
from werkzeug.exceptions import HTTPException
from werkzeug.security import check_password_hash, generate_password_hash

from import_data import FIELDS, LABELS, LOOKUP_DIMENSIONS, ROOT, SNAPSHOT, WORKBOOK

YT_ROOT = ROOT.parent / "Yt Dash"
sys.path.insert(0, str(YT_ROOT))
spec = importlib.util.spec_from_file_location("veto_yt_auth", YT_ROOT / "app.py")
auth = importlib.util.module_from_spec(spec)
spec.loader.exec_module(auth)
sys.path.remove(str(YT_ROOT))

DIMENSIONS = {"sheet": "Calendar sheet", **dict(zip(FIELDS, LABELS)), **LOOKUP_DIMENSIONS}
MONTH = re.compile(r"\d{4}-(?:0[1-9]|1[0-2])")
PERIOD_FILTERS = ("sheet", "month_year", "fy")
CLIENT_SQL = """CASE WHEN lower(trim(advertiser)) NOT IN
    ('', '-', 'na', 'n.a', 'n/a', '#n/a', 'unknown', 'null')
    THEN lower(trim(advertiser)) END"""
FILTER_ALIASES = {
    "zone": {
        "north": "North", "south": "South", "east": "East", "west": "West",
        "govt": "GOVT", "govt.": "GOVT", "west-guj": "West-Guj", "west-mp": "West-MP", "west mp": "West-MP",
        **{value: "Unassigned" for value in ("", "-", "na", "n.a", "n.a.", "n/a", "#n/a", "unknown", "null")},
    },
    "client_type": {value.lower(): value for value in ("CORPORATE", "SME", "RETAIL", "GOVT", "POLITICAL")},
    "master_agency": {"direct": "Direct"},
    "sister_agency": {"direct": "Direct"},
    "barc_language": {"english": "ENGLISH", "punjabi": "PUNJABI"},
    "barc_region": {"karanataka": "Karnataka", "karnataka": "Karnataka"},
}
CASE_INSENSITIVE_FILTERS = {"advertiser", "advertiser_group", "master_agency", "sister_agency"}


def filter_label_sql(field, aliases):
    # Both field and aliases come from FILTER_ALIASES, never from request parameters.
    cases = " ".join(f"WHEN '{old}' THEN '{new}'" for old, new in aliases.items())
    return f"CASE lower(trim(coalesce({field}, ''))) {cases} ELSE trim({field}) END"


DIMENSION_SQL = {
    "channel": "trim(channel)",
    "advertiser": "trim(advertiser)",
    "advertiser_group": "trim(advertiser_group)",
    "con": "replace(con, '&amp;', '&')",
    **{field: filter_label_sql(field, aliases) for field, aliases in FILTER_ALIASES.items()},
}
ZONE_SQL = DIMENSION_SQL["zone"]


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
        aliases = FILTER_ALIASES.get(name)
        if aliases is not None:
            options = [aliases.get(value.strip().lower(), value.strip()) for value in options]
        if name in CASE_INSENSITIVE_FILTERS:
            conditions.append(f"lower(coalesce({column}, '')) IN (SELECT lower(trim(unnest(?))))")
        elif name == "con":
            conditions.append(f"coalesce({column}, '') IN (SELECT replace(unnest(?), '&amp;', '&'))")
        else:
            conditions.append(f"coalesce({column}, '') IN (SELECT unnest(?))")
        values.append(options)
    for name, operator in (("from", ">="), ("to", "<=")):
        month = params.get(name, "")
        if month:
            if not MONTH.fullmatch(month) or month.startswith("0000"):
                abort(400, "Invalid report month.")
            conditions.append(f"report_month {operator} CAST(? AS DATE)")
            values.append(month + "-01")
    if params.get("from") and params.get("to") and params["from"] > params["to"]:
        abort(400, "The start month must come before the end month.")
    return (" WHERE " + " AND ".join(conditions) if conditions else ""), values


def compressed_json(**payload):
    response = jsonify(**payload)
    if response.content_length >= 16_384:
        response.vary.add("Accept-Encoding")
        if request.accept_encodings["gzip"] > 0:
            response.set_data(compress(response.get_data(), compresslevel=3, mtime=0))
            response.headers["Content-Encoding"] = "gzip"
    return response


def comparison_windows(params):
    explicit = params.getlist("period")
    if explicit:
        if len(explicit) > 5 or len(set(explicit)) != len(explicit):
            raise ValueError("Choose up to five different periods.")
        ranges = []
        for key in explicit:
            start, _, end = key.partition(":")
            ranges.append((key, start, end))
    else:
        start, end = params.get("from", ""), params.get("to", "")
        if not MONTH.fullmatch(start) or not MONTH.fullmatch(end):
            raise ValueError("Choose a valid month range to compare.")
        base, through = int(start[:4]), int(end[:4])
        years = params.getlist("year")
        if any(not re.fullmatch(r"[0-9]{4}", year) or not 1900 <= int(year) < base for year in years):
            raise ValueError("Comparison years must precede the selected period.")
        years = [base, *sorted({int(year) for year in years}, reverse=True)]
        if len(years) > 5:
            raise ValueError("Choose up to four historical years.")
        ranges = [(year, f"{year:04d}{start[4:]}", f"{year + through - base:04d}{end[4:]}") for year in years]
    windows = []
    for key, start, end in ranges:
        if not MONTH.fullmatch(start) or not MONTH.fullmatch(end) or start > end or int(start[:4]) < 1900:
            raise ValueError("Choose a valid start and end month for every period.")
        begin = datetime.fromisoformat(start + "-01").date()
        finish = datetime.fromisoformat(end + "-01").date()
        length = (finish.year - begin.year) * 12 + finish.month - begin.month + 1
        if length > 36:
            raise ValueError("Each comparison period can contain up to 36 months.")
        windows.append((key, begin, finish, length))
    return sorted(windows, key=lambda window: (window[1], window[2]))


def months_in_window(begin, length):
    start = begin.year * 12 + begin.month - 1
    return [datetime(index // 12, index % 12 + 1, 1).date()
            for index in range(start, start + length)]


def create_app(directory=ROOT / "instance", snapshot=SNAPSHOT, seed=None, workbook=WORKBOOK):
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
        if request.endpoint in {"static", "india_tv_logo", "india_tv_white_logo"}:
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
        if request.endpoint not in {"static", "india_tv_logo", "india_tv_white_logo"}:
            response.headers["Cache-Control"] = "no-store"
        return response

    @app.errorhandler(HTTPException)
    def request_error(error):
        if request.path.startswith("/api/"):
            return jsonify(error=error.description), error.code
        return error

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

    @app.get("/assets/india-tv-logo.png")
    def india_tv_logo():
        return send_file(ROOT / "INDIA TV LOGO BLACK.png", mimetype="image/png")

    @app.get("/assets/india-tv-logo-white.png")
    def india_tv_white_logo():
        return send_file(ROOT / "india tv logo white.png", mimetype="image/png")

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
        return render_template("overview.html", dimensions=DIMENSIONS,
                               filter_aliases=FILTER_ALIASES, case_insensitive_filters=CASE_INSENSITIVE_FILTERS,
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

    @app.get("/api/compare-period")
    @auth.require_login
    def compare_period():
        if not snapshot.is_file():
            return jsonify(month=None)
        params = request.args.copy()
        for field in list(params):
            if field not in (*PERIOD_FILTERS, "from", "to"):
                params.poplist(field)
        where, args = filter_scope(params)
        with duckdb.connect(config={"threads": 2}) as db:
            first, last = db.execute(
                "SELECT strftime(min(report_month), '%Y-%m'), strftime(max(report_month), '%Y-%m') FROM read_parquet(?)" + where,
                [str(snapshot), *args],
            ).fetchone()
        return jsonify(first=first, last=last)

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
        return compressed_json(market_seconds=market_seconds, market_clients=market_clients,
                               records=records, through=through, channels=channels, revision=revision_id)

    @app.get("/api/channel-clients")
    @auth.require_login
    def channel_clients():
        if not snapshot.is_file():
            return jsonify(error="The first workbook import is still pending."), 503
        revision_id = str(snapshot.stat().st_mtime_ns)
        where, args = filter_scope(request.args)
        where += (" AND " if where else " WHERE ") + "nullif(trim(channel), '') IS NOT NULL"
        with duckdb.connect(config={"threads": 2}) as db:
            rows = db.execute(f"""
                WITH scoped AS (
                    SELECT {CLIENT_SQL} AS client, trim(advertiser) AS label,
                           trim(channel) AS channel, airtime
                    FROM read_parquet(?) {where}
                ), by_channel AS (
                    SELECT client, channel, min(label) AS label, sum(airtime) AS seconds,
                           grouping(client) AS channel_total
                    FROM scoped GROUP BY GROUPING SETS ((client, channel), (channel))
                )
                SELECT client, min(label), map(list(channel), list(seconds)), sum(seconds)
                FROM by_channel
                WHERE channel_total = 1 OR client IS NOT NULL
                GROUP BY client ORDER BY client NULLS FIRST
            """, [str(snapshot), *args]).fetchall()
        totals = rows[0][2] if rows else {}
        channels = sorted(totals, key=lambda channel: (-totals[channel], channel.lower(), channel))
        return compressed_json(channels=channels, revision=revision_id,
                               clients=[{"name": name, "by_channel": by_channel, "total": total}
                                        for _, name, by_channel, total in rows[1:]])

    @app.get("/api/advertisers")
    @auth.require_login
    def advertisers():
        if not snapshot.is_file():
            return jsonify(error="The first workbook import is still pending."), 503
        revision_id = str(snapshot.stat().st_mtime_ns)
        where, args = filter_scope(request.args)
        with duckdb.connect(config={"threads": 2}) as db:
            rows = db.execute(f"""
                WITH scoped AS (
                    SELECT {CLIENT_SQL} AS client, trim(advertiser) AS label,
                           nullif(trim(channel),'') AS channel, airtime, report_month
                    FROM read_parquet(?) {where}
                ), by_channel AS (
                    SELECT client, channel, min(label) AS label, sum(airtime) AS seconds,
                           count(*) AS records, max(report_month) AS through
                    FROM scoped WHERE client IS NOT NULL AND channel IS NOT NULL
                    GROUP BY client, channel
                )
                SELECT client, min(label), sum(seconds), count(*),
                       first(channel ORDER BY seconds DESC, channel), sum(records),
                       strftime(max(through), '%Y-%m')
                FROM by_channel GROUP BY client ORDER BY 3 DESC, client
            """, [str(snapshot), *args]).fetchall()
        market_seconds = sum(row[2] for row in rows)
        return compressed_json(market_seconds=market_seconds, market_clients=len(rows),
                       records=sum(row[5] for row in rows),
                       through=max((row[6] for row in rows), default=None), revision=revision_id,
                       advertisers=[{
                           "key": key, "advertiser": name, "fct_seconds": seconds,
                           "fct_share": 100 * seconds / market_seconds if market_seconds else None,
                           "channels_reached": channels, "top_channel": top_channel,
                       } for key, name, seconds, channels, top_channel, _, _ in rows])

    @app.get("/api/advertiser-channels")
    @auth.require_login
    def advertiser_channels():
        if not snapshot.is_file():
            return jsonify(error="The first workbook import is still pending."), 503
        client = request.args.get("client", "").strip().lower()
        if not client or len(client) > 1000:
            return jsonify(error="Choose an advertiser."), 400
        where, args = filter_scope(request.args)
        with duckdb.connect(config={"threads": 2}) as db:
            rows = db.execute(f"""
                WITH scoped AS (
                    SELECT {CLIENT_SQL} AS client, nullif(trim(channel),'') AS channel, airtime
                    FROM read_parquet(?) {where}
                )
                SELECT channel, sum(airtime) FILTER (WHERE client = ?) AS seconds
                FROM scoped WHERE channel IS NOT NULL
                GROUP BY channel ORDER BY seconds DESC NULLS LAST, channel
            """, [str(snapshot), *args, client]).fetchall()
        seconds_by_channel = {channel: seconds or 0 for channel, seconds in rows}
        for channel in request.args.getlist("channel"):
            if channel:
                seconds_by_channel.setdefault(channel, 0)
        total = sum(seconds_by_channel.values())
        channels = sorted(seconds_by_channel.items(), key=lambda item: (-item[1], item[0].casefold(), item[0]))
        return jsonify(channels=[{"name": channel, "seconds": seconds, "share": seconds / total if total else None}
                                 for channel, seconds in channels])

    @app.get("/api/zones")
    @auth.require_login
    def zones():
        if not snapshot.is_file():
            return jsonify(error="The first workbook import is still pending."), 503
        revision_id = str(snapshot.stat().st_mtime_ns)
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
        return jsonify(seconds=total, clients=clients, channels=channels, records=records, revision=revision_id, zones=[
            {"name": name, "seconds": seconds, "share": seconds / total if total else None,
             "clients": advertisers, "channels": feeds, "records": count}
            for _, name, seconds, advertisers, feeds, count in rows[1:]
        ])

    @app.get("/api/zone-advertisers")
    @auth.require_login
    def zone_advertisers():
        if not snapshot.is_file():
            return jsonify(error="The first workbook import is still pending."), 503
        zone = request.args.get("region", "").strip()
        if not zone or len(zone) > 200:
            return jsonify(error="Choose a zone."), 400
        zone = FILTER_ALIASES["zone"].get(zone.lower(), zone)
        where, args = filter_scope(request.args)
        with duckdb.connect(config={"threads": 2}) as db:
            total, = db.execute(f"""
                SELECT coalesce(sum(airtime),0) FROM read_parquet(?) {where}
                {"AND" if where else "WHERE"} ({ZONE_SQL}) = ? AND nullif(trim(channel),'') IS NOT NULL
            """, [str(snapshot), *args, zone]).fetchone()
            rows = db.execute(f"""
                WITH scoped AS (
                    SELECT {CLIENT_SQL} AS client, trim(advertiser) AS label, airtime,
                           nullif(trim(channel),'') AS channel
                    FROM read_parquet(?) {where} {"AND" if where else "WHERE"} ({ZONE_SQL}) = ?
                )
                SELECT min(label), sum(airtime), count(DISTINCT channel), count(*) OVER ()
                FROM scoped WHERE client IS NOT NULL AND channel IS NOT NULL
                GROUP BY client ORDER BY 2 DESC, 1 LIMIT 25
            """, [str(snapshot), *args, zone]).fetchall()
        return jsonify(advertisers=[{"name": name, "seconds": seconds, "channels": channels,
                                     "share": seconds / total if total else None}
                                    for name, seconds, channels, _ in rows],
                       count=rows[0][3] if rows else 0)

    @app.get("/api/compare")
    @auth.require_login
    def compare():
        if not snapshot.is_file():
            return jsonify(error="The first workbook import is still pending."), 503
        revision_id = str(snapshot.stat().st_mtime_ns)
        try:
            windows = comparison_windows(request.args)
        except ValueError as error:
            return jsonify(error=str(error)), 400
        params = request.args.copy()
        for field in ("from", "to", *PERIOD_FILTERS):
            params.poplist(field)
        where, args = filter_scope(params)
        by_advertiser = request.args.get("by") == "advertiser"
        entity = "client" if by_advertiser else "channel"
        entity_label = "min(label)" if by_advertiser else "channel"
        known_client = "AND client IS NOT NULL" if by_advertiser else ""
        period_params = request.args.copy()
        for field in list(period_params):
            if field not in (*PERIOD_FILTERS, "from", "to"):
                period_params.poplist(field)
        period_where, period_args = filter_scope(period_params)
        anchor_key = request.args.get("anchor", "")
        anchor_start, _, anchor_end = anchor_key.partition(":")
        period_filtered = any(period_params.getlist(field) for field in PERIOD_FILTERS)
        if period_filtered and not (MONTH.fullmatch(anchor_start) and MONTH.fullmatch(anchor_end)):
            return jsonify(error="A selected month range is required for the period filters."), 400
        anchor_match = period_where.removeprefix(" WHERE ") if period_filtered else "TRUE"
        month_lists = {}
        with duckdb.connect(config={"threads": 2}) as db:
            available = {row[0] for row in db.execute(
                "SELECT DISTINCT report_month FROM read_parquet(?)", [str(snapshot)]
            ).fetchall()}
            selected_months = set()
            if period_filtered:
                selected_months = {month for (month,) in db.execute(
                    "SELECT DISTINCT report_month FROM read_parquet(?)" + period_where,
                    [str(snapshot), *period_args],
                ).fetchall() if month}
            pairs = []
            for key, begin, finish, length in windows:
                calendar = months_in_window(begin, length)
                aligned = period_filtered and begin.isoformat()[5:7] == anchor_start[5:] and finish.isoformat()[5:7] == anchor_end[5:] and (
                    finish.year - begin.year == int(anchor_end[:4]) - int(anchor_start[:4]))
                offsets = [i for i, month in enumerate(calendar) if not aligned or
                           month.replace(year=month.year + int(anchor_start[:4]) - begin.year) in selected_months]
                month_lists[key] = (calendar, offsets)
                pairs.extend((key, calendar[i]) for i in offsets)
            rows = db.execute(f"""
                WITH periods AS (
                    SELECT unnest(?::VARCHAR[]) AS period, unnest(?::DATE[]) AS month
                ), scoped AS (
                    SELECT report_month, trim(channel) AS channel, airtime, {CLIENT_SQL} AS client,
                           trim(advertiser) AS label, ({anchor_match}) AS in_anchor_scope
                    FROM read_parquet(?) {where}
                )
                SELECT period, grouping({entity}), {entity}, coalesce(sum(airtime),0),
                       count(DISTINCT client), count(*), {entity_label}
                FROM periods JOIN scoped ON report_month = month
                WHERE nullif(channel,'') IS NOT NULL {known_client} AND (period <> ? OR in_anchor_scope)
                GROUP BY GROUPING SETS ((period),(period,{entity}))
            """, [[str(key) for key, _ in pairs], [month for _, month in pairs],
                  *(period_args if period_filtered else []), str(snapshot), *args, anchor_key]).fetchall()
        market = {year: (seconds, clients, records) for year, total, _, seconds, clients, records, _ in rows if total}
        channels = {}
        labels = {}
        for year, total, channel, seconds, clients, _, label in rows:
            if not total:
                channels.setdefault(channel, {})[year] = {"seconds": seconds, "clients": clients}
                labels[channel] = min(labels.get(channel, label), label)
        periods = []
        for key, begin, finish, expected in windows:
            calendar, offsets = month_lists[key]
            expected = len(offsets)
            covered = sum(calendar[i] in available for i in offsets)
            seconds, clients, records = market.get(str(key), (0, 0, 0))
            periods.append({"key": key, "year": begin.year, "from": begin.isoformat()[:7], "to": finish.isoformat()[:7], "covered": covered,
                            "expected": expected, "month_offsets": offsets, "seconds": seconds if covered else None,
                            "clients": clients if covered else None, "records": records if covered else None})
        if by_advertiser:
            return compressed_json(periods=periods, advertisers=channels, advertiser_labels=labels, revision=revision_id)
        return compressed_json(periods=periods, channels=channels, revision=revision_id)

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
        if field == "channel":
            where += f" AND nullif({column}, '') IS NOT NULL"
        label_expression = f"coalesce({column}, '')"
        merge_case = field in CASE_INSENSITIVE_FILTERS
        selection = f"min({label_expression})" if merge_case else f"DISTINCT {label_expression}"
        grouping = f"GROUP BY lower({label_expression})" if merge_case else ""
        with duckdb.connect(config={"threads": 2}) as db:
            rows = db.execute(f"""
                SELECT {selection} AS label
                FROM read_parquet(?) {where}
                {grouping}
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
                                [sys.executable, "-u", str(ROOT / "import_data.py"),
                                 "--source", str(workbook), "--output", str(snapshot)],
                                stdout=log, stderr=subprocess.STDOUT, cwd=ROOT,
                                creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0),
                            )
                        message = "Refresh started. The dashboard will use the new snapshot after validation."
            elif auth.valid_email(email) and op in {"add", "reset", "disable", "enable"}:
                reset_self = False
                with g.db:
                    g.db.execute("BEGIN IMMEDIATE")
                    account = g.db.execute("SELECT role FROM users WHERE username=?", (email,)).fetchone()
                    if op == "add" and account is None and 8 <= len(password) <= auth.MAX_PASSWORD_LENGTH:
                        g.db.execute("INSERT INTO users VALUES (?, ?, 'viewer')", (email, generate_password_hash(password)))
                        message = "Viewer created."
                    elif op == "reset" and account and (account["role"] == "viewer" or email == g.user["username"]) and 8 <= len(password) <= auth.MAX_PASSWORD_LENGTH:
                        g.db.execute("UPDATE users SET password=? WHERE username=?", (generate_password_hash(password), email))
                        g.db.execute("DELETE FROM sessions WHERE username=?", (email,))
                        message = "Password updated. Previous sessions were signed out."
                        reset_self = email == g.user["username"]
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
                if reset_self:
                    session.clear()
                    return redirect(url_for("login"))
            else:
                message = "Check the account email and requested action."
        accounts = g.db.execute("""
            SELECT username,role,username IN (SELECT username FROM disabled_viewers) AS disabled
            FROM users ORDER BY role,username
        """).fetchall()
        imported = snapshot.stat().st_mtime if snapshot.is_file() else None
        timestamp = datetime.fromtimestamp(imported, timezone(timedelta(hours=5, minutes=30))).strftime("%d %b %Y, %H:%M IST") if imported else ""
        import_status = import_process.poll() if import_process is not None else None
        return render_template("admin.html", csrf=session["csrf"], accounts=accounts, message=message,
                               timestamp=timestamp, import_status=import_status,
                               refreshing=import_process is not None and import_status is None)

    return app


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--port", type=int, default=8842)
    args = parser.parse_args()
    serve(create_app(seed=YT_ROOT / "instance" / "accounts.sqlite3"),
          host="127.0.0.1", port=args.port, threads=4, trusted_proxy="127.0.0.1",
          trusted_proxy_headers={"x-forwarded-for", "x-forwarded-proto"})
