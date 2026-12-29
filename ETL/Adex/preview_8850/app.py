"""Loopback-only Adex dashboard backed by a replaceable Parquet snapshot."""

import importlib.util
from contextlib import closing
from datetime import datetime, timedelta, timezone
from gzip import compress
from io import BytesIO
from pathlib import Path
import re
import secrets
import subprocess
import sys
from threading import Lock
from time import time

import duckdb
from flask import Flask, abort, g, jsonify, redirect, render_template, request, send_file, session, url_for
from werkzeug.datastructures import MultiDict
from werkzeug.exceptions import HTTPException
from werkzeug.security import check_password_hash, generate_password_hash

from government_fct import CENTRAL_ADVERTISERS, GOVERNMENT_SCOPES, RATE_FIELDS, RATE_SCHEMA, STATE_ADVERTISERS, parse_rate_card
from .import_data import FIELDS, LABELS, LOOKUP_DIMENSIONS, ROOT, WORKBOOK
from .sections import ALL_SECTIONS, GROUPS, MATRICES, SECTIONS, viewer_sections
from overview_summary import summarize_overview
from report_dates import report_calendar, report_db, select_window
from sales_analysis import sales_analysis as aggregate_sales_analysis
from sales_growth import GROUP_FIELDS, advertiser_overlap, growth_report, monthly_buying
from sales_opportunities import DEFAULT_CHANNEL, DECK_CHANNELS, DECK_FROM, DECK_TO, build_opportunities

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
UNASSIGNED = {value: "Unassigned" for value in ("", "-", "na", "n.a", "n.a.", "n/a", "#n/a", "unknown", "null", "unassigned")}
FILTER_ALIASES = {
    "zone": {
        "north": "North", "north - pun": "North", "north-raj": "North",
        "south": "South", "east": "East",
        "west": "West", "west-guj": "West", "west-mp": "West", "west mp": "West", "west-pune": "West",
        "govt": "GOVT", "govt.": "GOVT",
        **UNASSIGNED,
    },
    "client_type": {value.lower(): value for value in ("CORPORATE", "SME", "RETAIL", "GOVT", "POLITICAL")},
    "master_agency": {"direct": "Direct", **UNASSIGNED},
    "sister_agency": {"direct": "Direct", **UNASSIGNED},
    "barc_language": {"english": "ENGLISH", "punjabi": "PUNJABI"},
    "barc_region": {"karanataka": "Karnataka", "karnataka": "Karnataka"},
}
CASE_INSENSITIVE_FILTERS = {"advertiser", "advertiser_group", "master_agency", "sister_agency", "brand", "category"}


def filter_label_sql(field, aliases):
    # Both field and aliases come from FILTER_ALIASES, never from request parameters.
    cases = " ".join(f"WHEN '{old}' THEN '{new}'" for old, new in aliases.items())
    return f"CASE lower(trim(coalesce({field}, ''))) {cases} ELSE trim({field}) END"


DIMENSION_SQL = {
    "channel": "trim(channel)",
    "advertiser": "trim(advertiser)",
    "advertiser_group": "trim(advertiser_group)",
    "brand": "trim(brand)",
    "category": "trim(category)",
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


empty_labels = "('', '-', 'na', 'n.a', 'n.a.', 'n/a', '#n/a', 'unknown', 'null')"

def known(field):
    return f"CASE WHEN lower(trim(coalesce({field}, ''))) NOT IN {empty_labels} THEN trim({field}) END"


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
    report_year = params.get("report_year")
    if report_year:
        if not re.fullmatch(r"[1-9][0-9]{3}", report_year):
            abort(400, "Invalid report year.")
        conditions.append("report_month BETWEEN CAST(? AS DATE) AND CAST(? AS DATE)")
        values.extend((report_year + "-01-01", report_year + "-12-01"))
    return (" WHERE " + " AND ".join(conditions) if conditions else ""), values


def aligned_year_scope(db, snapshot, params):
    if "year_periods" in g and not any(params.getlist(k) for k in PERIOD_FILTERS):
        dimensions = params.copy()
        dimensions.poplist("from")
        dimensions.poplist("to")
        where, args = filter_scope(dimensions)
        return where, args, g.year_periods
    period_fields = (*PERIOD_FILTERS, "from", "to")
    period_params = MultiDict((field, value) for field in period_fields for value in params.getlist(field))
    period_where, period_args = filter_scope(period_params)
    anchor_match = period_where.removeprefix(" WHERE ") or "TRUE"
    tagged = any(period_params.getlist(field) for field in PERIOD_FILTERS)
    available = db.execute(f"""
        SELECT report_month, bool_or({anchor_match}) AS selected
        FROM report_rows(?) WHERE report_month IS NOT NULL
        GROUP BY report_month ORDER BY report_month
    """, [*period_args, str(snapshot)]).fetchall()
    selected = [month for month, matches in available if matches]
    if not selected:
        return " WHERE FALSE", [], {}

    latest = selected[-1]
    start = period_params.get("from", "")
    first_month = int(start[5:]) if start and int(start[:4]) == latest.year else 1
    months = [month.month for month in selected if month.year == latest.year] if tagged else list(range(first_month, latest.month + 1))
    coverage = {}
    for month, matches in available:
        if month.year <= latest.year and month.month in months and (month.year != latest.year or not tagged or matches):
            coverage[month.year] = coverage.get(month.year, 0) + 1
    periods = {year: {"from": f"{year}-{months[0]:02d}", "to": f"{year}-{months[-1]:02d}",
                      "expected": len(months), "covered": covered}
               for year, covered in coverage.items()}

    dimensions = params.copy()
    for field in period_fields:
        dimensions.poplist(field)
    where, args = filter_scope(dimensions)
    where += (" AND " if where else " WHERE ") + "year(report_month) <= ? AND month(report_month) IN (SELECT unnest(?))"
    args.extend((latest.year, months))
    if tagged:
        where += f" AND (year(report_month) <> ? OR {anchor_match})"
        args.extend((latest.year, *period_args))
    return where, args, periods


def channels_with_fct(db, path, current, prior, where, args, period_condition, period_args):
    return [channel for (channel,) in db.execute(f"""
        SELECT trim(channel) AS name
        FROM report_rows(?) {where} {"AND" if where else "WHERE"} nullif(trim(channel), '') IS NOT NULL
          AND airtime > 0 AND report_month IN (SELECT unnest(?::DATE[]))
          AND (report_month IN (SELECT unnest(?::DATE[])) OR ({period_condition}))
        GROUP BY name ORDER BY sum(airtime) DESC, lower(name), name
    """, [path, *args, sorted(set(current + prior)), prior, *period_args]).fetchall()]


def compressed_json(**payload):
    if g.get("window") and request.endpoint in {"sales_analysis", "sales_opportunities", "sales_growth"}:
        window = g.window
        payload.get("scope", payload)["date_labels"] = {"prior": window.label(True), "current": window.label()}
    response = jsonify(**payload)
    if response.content_length >= 16_384:
        response.vary.add("Accept-Encoding")
        if request.accept_encodings["gzip"] > 0:
            response.set_data(compress(response.get_data(), compresslevel=3, mtime=0))
            response.headers["Content-Encoding"] = "gzip"
    return response


def parse_month_window(start, end):
    if not MONTH.fullmatch(start) or not MONTH.fullmatch(end) or start > end or int(start[:4]) < 1900:
        raise ValueError("Choose a valid start and end month for every period.")
    begin = datetime.fromisoformat(start + "-01").date()
    finish = datetime.fromisoformat(end + "-01").date()
    length = (finish.year - begin.year) * 12 + finish.month - begin.month + 1
    if length > 36:
        raise ValueError("Each comparison period can contain up to 36 months.")
    return begin, length


def months_in_window(begin, length):
    start = begin.year * 12 + begin.month - 1
    return [datetime(index // 12, index % 12 + 1, 1).date()
            for index in range(start, start + length)]


REPORT_ACCESS = {
    "report": {"tables/channel"}, "advertisers": {"tables/channel"},
    "advertiser_channels": {"tables/channel"},
    "yearly_overview": {"tables/channel", "tables/zones"},
    "zones": {"tables/zones"}, "zone_advertisers": {"tables/zones"},
    "zone_channels": {"tables/zones"},
    "channel_clients": {"activity", "opportunities", "sales-analysis", "tables/advertiser", "v4"},
    "sales_opportunities": {"opportunities", "tables/agency"},
    "sales_analysis": {"tables/channel", "tables/agency", "tables/advertiser"},
}
GROWTH_ACCESS = {
    "overlap": "activity", "monthly": "tables/advertiser", "movement": "tables/advertiser",
    "agency": "tables/agency", "brand": "tables/category", "category": "tables/category",
}


def check_section_access():
    endpoint = request.endpoint
    if endpoint in {"revision", "months", "options"}:
        return
    if endpoint == "briefing":
        section = request.args.get("_section")
        field = request.args.get("breakdown", request.args.get("agency_by"))
        impact = request.args.get("impact") == "1"
        if field is not None:
            if field not in MATRICES:
                abort(400, "Choose Master Agency, Sister Agency or Brand.")
            required = MATRICES[field]
            if section in ("overview", required) and required in g.sections and not impact:
                return
        elif section is None and g.sections == ALL_SECTIONS:
            return
        elif section in g.sections and section not in MATRICES.values() and (
                section not in GROUPS["Reports"] or section == "v4"):
            if not impact or section in ("overview", "overview/extra"):
                return
        abort(403, "This section is not available for your account.")
    if endpoint == "zone_channels" and request.args.get("years") != "1" and g.sections & {"zones","v4"}:
        return
    if endpoint == "yearly_overview" and request.args.get("by") == "advertiser" and "tables/channel" not in g.sections:
        abort(403)
    if endpoint == "sales_growth" and GROWTH_ACCESS.get(request.view_args["section"]) in g.sections:
        return
    if g.sections.intersection(REPORT_ACCESS.get(endpoint, ())):
        return
    abort(403, "This report is not available for your account.")


def create_app(directory, snapshot, seed=None, workbook=WORKBOOK):
    directory = Path(directory)
    snapshot = Path(snapshot)
    database, secret = auth.initialize(directory)
    with closing(auth.connect(database)) as db, db:
        db.execute(RATE_SCHEMA)
        db.execute("""CREATE TABLE IF NOT EXISTS adex_viewer_access (
            username TEXT PRIMARY KEY REFERENCES users(username) ON DELETE CASCADE,
            sections TEXT NOT NULL
        )""")
    if seed is not None:
        bootstrap_admin(database, seed)
    app = Flask(__name__)
    app.config.update(
        SECRET_KEY=secret, SESSION_COOKIE_NAME="adex_session", SESSION_COOKIE_HTTPONLY=True,
        SESSION_COOKIE_SAMESITE="Strict", TRUSTED_HOSTS=["localhost", "127.0.0.1"],
        MAX_CONTENT_LENGTH=32 * 1024,
        TEMPLATES_AUTO_RELOAD=True,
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
            "SELECT u.username,u.role,(SELECT sections FROM adex_viewer_access WHERE username=u.username) AS sections "
            + auth.ACTIVE_SESSION,
            (auth.digest(token), time(), 0),
        ).fetchone() if token else None
        control = app.extensions.get("adex_control")
        if g.user:
            g.sections = viewer_sections(g.user)
        if control:
            response = control.context(app)
            if response is not None:
                return response
        if g.user:
            if request.path.startswith("/api/") and request.endpoint:
                check_section_access()
                if app.config.get("WORKBOOK_ADMIN") and snapshot.is_file():
                    select_window(snapshot)
        if request.endpoint == "workbook_action":
            if not g.user or (g.user["role"] != "admin" and not g.get("uploader")):
                abort(403)
            from workbook_admin import LIMIT
            request.max_content_length = LIMIT + 1024 * 1024
        elif control and request.endpoint == "admin" and g.user and g.user["role"] == "admin":
            request.max_content_length = (3 * 1024 * 1024 if request.args.get("tab")=="channels" else 512 * 1024)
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
        if request.endpoint == "login" and (control := app.extensions.get("adex_control")):
            message = {
                400: "We couldn’t read your sign-in request. Please try again.",
                401: "Your session ended. Please sign in again.",
                403: "This sign-in form has expired. Please sign in again.",
                413: "The sign-in request was too large. Please re-enter your details.",
                503: "Sign-in is temporarily unavailable. Please try again later.",
            }.get(error.code)
            if message:
                return control.login_page(message, error.code)
        return error

    @app.route("/login", methods=["GET", "POST"])
    def login():
        if control := app.extensions.get("adex_control"):
            return control.login()
        destination = url_for("overview")
        if g.user:
            return redirect(destination, code=303)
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
                        if app.config.get("WORKBOOK_ADMIN") and row["role"] == "admin":
                            destination = url_for("admin")
                        token = secrets.token_urlsafe(32)
                        g.db.execute("DELETE FROM sessions WHERE expires<=?", (now,))
                        g.db.execute("DELETE FROM login_failures WHERE client=?", (client,))
                        g.db.execute("INSERT INTO sessions VALUES (?, ?, ?)",
                                     (auth.digest(token), email, now + auth.SESSION_SECONDS))
                        auth.audit(g.db, email, "sign_in")
                        session.clear()
                        session.update(token=token, csrf=secrets.token_urlsafe(32))
                        return redirect(destination, code=303)
                    g.db.execute("INSERT INTO login_failures VALUES (?, ?)", (client, now))
                    error, status = "Check your email and password.", 401
            session["login_feedback"] = (error, status, email[:254])
            return redirect(url_for("login"), code=303)
        error, status, email = session.pop("login_feedback", ("", 200, ""))
        return render_template("login.html", error=error, email=email,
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
            if control := app.extensions.get("adex_control"):
                control.journal.write(g.db, g.user["username"], "sign_out")
        session.clear()
        return redirect(url_for("login"), code=303)

    @app.get("/")
    @auth.require_login
    def overview():
        if not g.sections:
            if app.config.get("WORKBOOK_ADMIN"):
                return render_template("awaiting_data.html", paused=True, csrf=session["csrf"])
            return render_template("base.html", csrf=session["csrf"])
        defaults = DECK_CHANNELS
        if app.config.get("WORKBOOK_ADMIN"):
            if not snapshot.is_file():
                return render_template("awaiting_data.html", csrf=session["csrf"])
            app.extensions["adex_control"].catalog.scope()
            with report_db() as db:
                available = {r[0] for r in db.execute(
                    "SELECT DISTINCT trim(channel) FROM report_rows(?)", [str(snapshot)]).fetchall()}
            if not available:
                return render_template("awaiting_data.html", empty_scope=True, csrf=session["csrf"])
            # An empty default selection means all permitted channels, including non-deck viewers.
            defaults = [name for name in DECK_CHANNELS if name in available]
        return render_template("overview.html", dimensions=DIMENSIONS,
                               allowed_sections=sorted(g.sections), restricted=g.sections != ALL_SECTIONS,
                               filter_aliases=FILTER_ALIASES, case_insensitive_filters=CASE_INSENSITIVE_FILTERS,
                               default_channels=defaults,
                               csrf=session["csrf"])

    @app.get("/assets/overview-chart.js")
    @auth.require_login
    def overview_chart_library():
        return send_file(ROOT.parent / "Yt Dash" / "static" / "vendor" / "echarts-6.1.0.simple.min.js",
                         mimetype="text/javascript")

    @app.get("/health")
    def health():
        return jsonify(status="running")

    def report_revision():
        version = str(snapshot.stat().st_mtime_ns)
        return f"{version}-{g.catalog_revision}" if g.get("catalog_revision") else version

    @app.get("/api/revision")
    @auth.require_login
    def revision():
        return jsonify(revision=report_revision() if snapshot.is_file() else None)

    @app.get("/api/months")
    @auth.require_login
    def months():
        if not snapshot.is_file():
            return jsonify(months=[])
        calendar = {}
        if app.config.get("WORKBOOK_ADMIN"):
            try:
                days, _ = report_calendar(snapshot)
            except ValueError as error:
                abort(400, str(error))
            calendar = {day.isoformat(): code for day, code in days.items()}
            # The published calendar already applies the viewer's visibility rules.
            if not request.args:
                return jsonify(months=sorted({day[:7] for day in calendar}), calendar=calendar)
        where, args = filter_scope(request.args)
        where += (" AND " if where else " WHERE ") + "report_month IS NOT NULL"
        if request.args.get("coverage") in {"channel", "advertiser"}:
            where += " AND nullif(trim(channel), '') IS NOT NULL"
        if request.args.get("coverage") == "advertiser":
            where += f" AND {CLIENT_SQL} IS NOT NULL"
        with report_db() as db:
            available = db.execute(f"""
                SELECT DISTINCT strftime(report_month, '%Y-%m')
                FROM report_rows(?) {where} ORDER BY 1
            """, [str(snapshot), *args]).fetchall()
        return jsonify(months=[month for (month,) in available], calendar=calendar)

    @app.get("/api/briefing")
    @auth.require_login
    def briefing():
        if not snapshot.is_file():
            return jsonify(error="Waiting for the first workbook import."), 503
        version = report_revision()
        section = request.args.get("_section")
        breakdown = request.args.get("breakdown", request.args.get("agency_by"))
        with report_db() as db:
            window = g.get("window")
            if window:
                year = window.year
                expected = (window.last.year-window.first.year)*12 + window.last.month-window.first.month+1
                periods = {}
                for side, available in enumerate((window.available, window.prior_available)):
                    periods[year-side] = {
                        "from": f"{window.first.year-side:04d}-{window.first.month:02d}",
                        "to": f"{window.last.year-side:04d}-{window.last.month:02d}",
                        "label": window.label(bool(side)), "expected": expected, "covered": expected if available else 0}
            else:
                filter_scope(request.args)  # Validate the legacy monthly range before parsing.
                available = {r[0] for r in db.execute(
                    "SELECT DISTINCT report_month FROM report_rows(?) WHERE report_month IS NOT NULL",
                    [str(snapshot)]).fetchall()}
                if not available:
                    return jsonify(periods={}, revision=version)
                earliest, latest = min(available), max(available)
                default_start = earliest if request.args.get("to") else max(earliest, latest.replace(month=1))
                first = datetime.strptime(request.args.get("from") or default_start.strftime("%Y-%m"), "%Y-%m").date()
                last = datetime.strptime(request.args.get("to") or latest.strftime("%Y-%m"), "%Y-%m").date()
                if first < earliest or last > latest or last < first:
                    return jsonify(periods={}, revision=version)
                year = last.year
                current = months_in_window(first, (last.year-first.year)*12+last.month-first.month+1)
                prior = [m.replace(year=m.year-1) for m in current]
                periods = {y: {"from": dates[0].strftime("%Y-%m"), "to": dates[-1].strftime("%Y-%m"),
                               "expected": len(dates), "covered": len(available.intersection(dates))}
                           for y, dates in ((year, current), (year-1, prior))}
            filters = request.args.copy()
            for field in ("from", "to"):
                filters.poplist(field)
            where, args = filter_scope(filters)
            where += (" AND " if where else " WHERE ") + "nullif(trim(channel), '') IS NOT NULL"
            chosen = request.args.getlist("channel")
            focus = DEFAULT_CHANNEL if not chosen or DEFAULT_CHANNEL in chosen else chosen[0]
            include_impact = request.args.get("impact") == "1"
            if breakdown:
                # Match the filter's spelling and blank handling, including unassigned spots.
                expression = DIMENSION_SQL[breakdown]
                detail_fields = f"coalesce({expression}, '') AS item"
            else:
                detail_fields = f"""coalesce({ZONE_SQL}, 'Unassigned') AS area,
                                   {CLIENT_SQL} AS buyer, trim(advertiser) AS label"""
                if include_impact:
                    detail_fields += ", category, brand, master_agency"
            # Keep the two periods separate even when the same buyer uses several zones.
            if window:
                source = "report_rows(?)"
                keys = "? - period_side AS yr, report_month AS month_key, point_index, air_date"
                bindings = [year, str(snapshot)]
            else:
                source = """(SELECT unnest(?::DATE[]) AS month_key, unnest(?::INT[]) AS yr)
                            windows JOIN report_rows(?) ON report_month=month_key"""
                keys = "yr, month_key"
                bindings = [current+prior, [year]*len(current)+[year-1]*len(prior), str(snapshot)]
            db.execute(f"""
                CREATE TEMP TABLE facts AS
                SELECT {keys}, trim(channel) AS station, airtime AS sec, {detail_fields}
                FROM {source} {where}
            """, [*bindings, *args])
            channels = db.execute("""
                SELECT station, sum(sec) FILTER(WHERE yr=?), sum(sec) FILTER(WHERE yr=?)
                FROM facts GROUP BY station ORDER BY 2 DESC NULLS LAST, station
            """, [year, year - 1]).fetchall()
            if not chosen and channels and not any(row[0] == focus for row in channels):
                focus = channels[0][0]
            monthly = {}
            points = None
            gaps = {}
            if window:
                counts = db.execute("""
                    SELECT trim(channel), period_side, point_index, count(DISTINCT air_date)
                    FROM report_rows(?) GROUP BY 1,2,3
                """, [str(snapshot)]).fetchall()
                # Count observations before advertiser/zone filters. A recorded day
                # with no matching spots is zero, a day without source rows is NULL.
                days_by_point = {}
                days_by_channel = {}
                for name, side, i, n in counts:
                    if name == focus:
                        days_by_point[side, i] = n
                    days_by_channel.setdefault(name, [0, 0])[side] += n
                comparable = [name for name, (now, before) in days_by_channel.items()
                              if window.prior_available and now and before]
                current_covered = bool(days_by_channel.get(focus, [0])[0])
                expected_days = (len(window.rows_current), len(window.rows_prior))
                visible = {r[0] for r in channels} | {focus} | set(chosen)
                for side in (0, 1):
                    periods[year-side]["unreported"] = sorted(
                        name for name in visible if not days_by_channel.get(name, (0, 0))[side]
                    )
                for name in sorted(visible):
                    recorded = days_by_channel.get(name, [0, 0])
                    missing = [expected_days[side] - recorded[side] for side in (0, 1)]
                    if not window.prior_available:
                        missing[1] = 0
                    if any(missing):
                        gaps[name] = missing
                sums = {(i, year-y): sec for i, y, sec in db.execute("""
                    SELECT point_index, yr, sum(sec) FROM facts WHERE station=? GROUP BY 1,2
                """, [focus]).fetchall()}
                points = [dict(id=unit["key"], priorId=unit["old"],
                               current=sums.get((i, 0), 0) if (0, i) in days_by_point else None,
                               prior=sums.get((i, 1), 0) if (1, i) in days_by_point else None,
                               recorded=[days_by_point.get((side, i), 0) for side in (0, 1)],
                               expected=unit["counts"])
                          for i, unit in enumerate(window.units)]
            else:
                # One coverage scan, independent of advertiser and sales filters.
                coverage = dict(db.execute("""
                    SELECT trim(channel), list(DISTINCT report_month)
                    FROM report_rows(?) WHERE report_month IN (SELECT unnest(?::DATE[]))
                    GROUP BY 1
                """, [str(snapshot), current + prior]).fetchall())
                expected = len(set(current + prior))
                comparable = [name for name, dates in coverage.items() if len(dates) == expected]
                focus_dates = set(coverage.get(focus, []))
                current_covered = focus_dates.issuperset(current)
                # Multi-year windows can overlap. Keep each calendar month only once.
                if focus == DEFAULT_CHANNEL and section in (None, "overview", "v4"):
                    sums = dict(db.execute("""
                        SELECT month_key, max(seconds) FROM (
                            SELECT month_key, yr, sum(sec) AS seconds
                            FROM facts WHERE station=? GROUP BY month_key, yr
                        ) GROUP BY month_key
                    """, [focus]).fetchall())
                    monthly = {m.strftime("%Y-%m"): sums.get(m, 0) for m in focus_dates}
            if breakdown:
                group_key = "lower(item)" if breakdown in CASE_INSENSITIVE_FILTERS else "item"
                rows = db.execute(f"""
                    WITH grouped AS (
                        SELECT {group_key} AS item_key, min(item) AS label, station,
                               sum(sec) FILTER (WHERE yr=?) AS current_fct,
                               sum(sec) FILTER (WHERE yr=?) AS prior_fct
                        FROM facts GROUP BY 1, station
                    )
                    SELECT min(label) OVER (PARTITION BY item_key), station, current_fct, prior_fct
                    FROM grouped
                """, [year, year-1]).fetchall()
                result_key = "breakdownRows" if "breakdown" in request.args else "agencyRows"
                return compressed_json(periods=periods, focus=focus, channels=channels,
                                       **{result_key: rows}, coveredChannels=comparable, missingDays=gaps,
                                       currentCovered=current_covered, revision=version)
            zones = [] if section not in (None, "overview", "overview/extra", "v4") else db.execute("""
                SELECT area, sum(sec) FILTER(WHERE yr=? AND station=?),
                       sum(sec) FILTER(WHERE yr=? AND station=?),
                       sum(sec) FILTER(WHERE yr=? AND station<>?)
                FROM facts GROUP BY area ORDER BY 2 DESC NULLS LAST, area
            """, [year, focus, year - 1, focus, year, focus]).fetchall()
            clients = [] if section in ("zones", "sales-growth") else db.execute("""
                SELECT min(label), sum(sec) FILTER(WHERE yr=? AND station=?),
                       sum(sec) FILTER(WHERE yr=? AND station=?),
                       sum(sec) FILTER(WHERE yr=? AND station<>?)
                FROM facts WHERE buyer IS NOT NULL GROUP BY buyer
                ORDER BY 4 DESC NULLS LAST, 2 DESC NULLS LAST, 1
            """,
                [year, focus, year - 1, focus, year, focus]).fetchall()
            impact = {}
            if include_impact and focus == DEFAULT_CHANNEL and section != "overview/extra":
                # These names come from the existing permission-scoped coverage scan.
                # The comparison picker can change channel without changing the report.
                available_peers = days_by_channel if window else coverage
                impact["peerChannels"] = sorted(
                    (name for name in available_peers if name and name != focus), key=str.casefold
                )
                # An advertiser can be retained on one channel but lapsed on another.
                # Aggregate across all months and zones before assigning its cohort.
                impact["peers"] = db.execute("""
                    WITH buyers AS (
                        SELECT station, buyer,
                               greatest(0, sum(sec) FILTER (WHERE yr=?)) AS prev,
                               greatest(0, sum(sec) FILTER (WHERE yr=?)) AS curr
                        FROM facts WHERE station<>? AND buyer IS NOT NULL
                        GROUP BY station, buyer
                    ), cohorts AS (
                        SELECT station, prev, curr,
                               CASE WHEN prev=0 THEN 'Added' WHEN curr=0 THEN 'Lapsed'
                                    ELSE 'Retained' END AS cohort
                        FROM buyers WHERE prev>0 OR curr>0
                    )
                    SELECT station, cohort, count(*), sum(prev), sum(curr), sum(curr-prev)
                    FROM cohorts GROUP BY station, cohort
                """, [year - 1, year, focus]).fetchall()
            if include_impact:
                fields = ("category", "brand") if section == "overview/extra" else ("category", "brand", "master_agency")
                for field in fields:
                    impact[field] = db.execute(f"""
                        WITH named AS (
                            SELECT {known(DIMENSION_SQL.get(field, field))} AS item, yr, sec FROM facts WHERE station=?
                        )
                        SELECT min(item), sum(sec) FILTER(WHERE yr=?), sum(sec) FILTER(WHERE yr=?)
                        FROM named WHERE item IS NOT NULL GROUP BY lower(item)
                    """, [focus, year, year - 1]).fetchall()
        return compressed_json(periods=periods, focus=focus, channels=channels, zones=zones,
                               comparable=focus in comparable, coveredChannels=comparable, missingDays=gaps,
                               currentCovered=current_covered, monthly=monthly, points=points,
                               grain=window.mode if window else "monthly",
                               clients=clients, impact=impact, revision=version)

    @app.get("/api/report")
    @auth.require_login
    def report():
        return overview_data(advertiser=False, yearly=False, insights=request.args.get("insights") == "1")

    @app.get("/api/advertisers")
    @auth.require_login
    def advertisers():
        return overview_data(advertiser=True, yearly=False)

    @app.get("/api/yearly-overview")
    @auth.require_login
    def yearly_overview():
        return overview_data(advertiser=request.args.get("by") == "advertiser", yearly=True)

    def overview_data(advertiser, yearly, insights=False):
        if not snapshot.is_file():
            return jsonify(error="The first workbook import is still pending."), 503
        revision_id = report_revision()
        report_year = "year(report_month)" if yearly else "NULL::BIGINT"
        with report_db() as db:
            if yearly:
                where, args, periods = aligned_year_scope(db, snapshot, request.args)
            else:
                where, args = filter_scope(request.args)
            where += (" AND " if where else " WHERE ") + "nullif(trim(channel), '') IS NOT NULL"
            if advertiser:
                where += f" AND {CLIENT_SQL} IS NOT NULL"
            scoped = f"""
                SELECT {report_year} AS report_year, trim(channel) AS channel, airtime,
                       report_month, {CLIENT_SQL} AS client, trim(advertiser) AS label
                FROM report_rows(?) {where}
            """
            if advertiser:
                rows = db.execute(f"""
                    WITH scoped AS ({scoped}), by_channel AS (
                        SELECT report_year, client, channel, min(label) AS label, coalesce(sum(airtime), 0) AS seconds,
                               count(*) AS records, min(report_month) AS first_month, max(report_month) AS last_month
                        FROM scoped GROUP BY report_year, client, channel
                    )
                    SELECT report_year, client, min(label), sum(seconds), count(*),
                           first(channel ORDER BY seconds DESC, channel), sum(records),
                           strftime(min(first_month), '%Y-%m'), strftime(max(last_month), '%Y-%m')
                    FROM by_channel GROUP BY report_year, client
                    ORDER BY report_year, 4 DESC, client
                """, [str(snapshot), *args]).fetchall()
            else:
                rows = db.execute(f"""
                    WITH scoped AS ({scoped})
                    SELECT report_year, grouping(channel) AS market, channel, coalesce(sum(airtime), 0),
                           count(DISTINCT client), count(*), strftime(min(report_month), '%Y-%m'),
                           strftime(max(report_month), '%Y-%m')
                    FROM scoped GROUP BY GROUPING SETS ((report_year), (report_year, channel))
                    ORDER BY report_year, market DESC, 4 DESC, lower(channel), channel
                """, [str(snapshot), *args]).fetchall()
        reports = {}
        entity = "advertisers" if advertiser else "channels"
        if advertiser:
            for year, key, name, seconds, channels, top_channel, records, first, through in rows:
                data = reports.setdefault(year, {"market_seconds": 0, "market_clients": 0, "records": 0,
                                                 "first": first, "through": through, entity: []})
                data["market_seconds"] += seconds
                data["market_clients"] += 1
                data["records"] += records
                if first and (not data["first"] or first < data["first"]):
                    data["first"] = first
                if through and (not data["through"] or through > data["through"]):
                    data["through"] = through
                data[entity].append({"key": key, "advertiser": name, "fct_seconds": seconds,
                                     "channels_reached": channels, "top_channel": top_channel})
        else:
            for year, market, channel, seconds, clients, records, first, through in rows:
                if market:
                    reports[year] = {"market_seconds": seconds, "market_clients": clients, "records": records,
                                     "first": first, "through": through, entity: []}
                else:
                    data = reports[year]
                    data[entity].append({"channel": channel, "fct_seconds": seconds, "clients": clients,
                                         "missed": data["market_clients"] - clients})
        for data in reports.values():
            total = data["market_seconds"]
            for row in data[entity]:
                row["fct_share"] = 100 * row["fct_seconds"] / total if total else None
        if yearly:
            row_key = "key" if advertiser else "channel"
            for year, data in reports.items():
                period = periods[year]
                previous_period = periods.get(year - 1)
                prior_seconds = {}
                if (previous_period and period.get("aligned", True) and previous_period.get("aligned", True)
                        and period["covered"] == period["expected"]
                        and previous_period["covered"] == previous_period["expected"]):
                    prior_seconds = {row[row_key]: row["fct_seconds"]
                                     for row in reports.get(year - 1, {}).get(entity, [])}
                for row in data[entity]:
                    prior = prior_seconds.get(row[row_key], 0)
                    row["fct_growth"] = (row["fct_seconds"] - prior) / prior if prior > 0 else None
            return compressed_json(years=[{"year": year, **periods[year], **data} for year, data in reports.items()], revision=revision_id)
        data = reports.get(None, {"market_seconds": 0, "market_clients": 0, "records": 0, "through": None, entity: []})
        data.pop("first", None)
        if insights:
            with report_db() as db:
                data["insights"] = overview_insights(db, str(snapshot), request.args, data["channels"])
        return compressed_json(**data, revision=revision_id)

    def overview_insights(db, path, params, rankings):
        period_fields = (*PERIOD_FILTERS, "from", "to", "report_year")
        scope = MultiDict((field, value) for field in period_fields for value in params.getlist(field))
        period_where, period_args = filter_scope(scope)
        available = db.execute(f"""
            SELECT report_month, bool_or({period_where.removeprefix(" WHERE ") or "TRUE"})
            FROM report_rows(?) WHERE report_month IS NOT NULL GROUP BY report_month ORDER BY report_month
        """, [*period_args, path]).fetchall()
        months = [month for month, included in available if included]
        if months and not any(scope.getlist(field) for field in PERIOD_FILTERS):
            first, last = months[0], months[-1]
            months = months_in_window(first, (last.year - first.year) * 12 + last.month - first.month + 1)
        latest_year = months[-1].year if months else None
        prior_months = [month.replace(year=month.year - 1) for month in months if month.year == latest_year]
        periods = [("current", month) for month in months] + [("prior", month) for month in prior_months]
        filters = params.copy()
        for field in period_fields:
            filters.poplist(field)
        where, args = filter_scope(filters)
        where += (" AND " if where else " WHERE ") + "nullif(trim(channel), '') IS NOT NULL"
        current_where, current_args = filter_scope(params)
        current_where += (" AND " if current_where else " WHERE ") + "nullif(trim(channel), '') IS NOT NULL"
        monthly = db.execute(f"""
            WITH periods AS (SELECT unnest(?::VARCHAR[]) AS period, unnest(?::DATE[]) AS month)
            SELECT p.period, report_month, trim(channel), sum(airtime)
            FROM report_rows(?) JOIN periods p ON p.month = report_month {where}
            AND (p.period = 'prior' OR ({period_where.removeprefix(" WHERE ") or "TRUE"}))
            GROUP BY p.period, report_month, trim(channel)
        """, [[period for period, _ in periods], [month for _, month in periods], path, *args, *period_args]).fetchall()
        selected = list(dict.fromkeys(params.getlist("channel")))
        coverage_channels = list(dict.fromkeys([DEFAULT_CHANNEL, *selected, *[row["channel"] for row in rankings[:5]]]))
        covered = set(db.execute("""
            SELECT DISTINCT trim(channel), report_month FROM report_rows(?)
            WHERE trim(channel) IN (SELECT unnest(?)) AND report_month IN (SELECT unnest(?::DATE[]))
        """, [path, coverage_channels, sorted({month for _, month in periods})]).fetchall())
        if not selected:
            covered.update((None, month) for month, _ in available)
        focus_selected = not selected or DEFAULT_CHANNEL in selected
        can_compare_peers = (
            focus_selected and bool(months)
            and any(channel != DEFAULT_CHANNEL for channel in (selected or [row["channel"] for row in rankings]))
            and all((channel, month) in covered for month in months for channel in [DEFAULT_CHANNEL, *(selected or [None])])
        )
        discovery_queries = """
            UNION ALL
            SELECT 'focus_top', client, name, focus, peer FROM (
                SELECT * FROM buyers WHERE focus > 0 ORDER BY focus DESC, client LIMIT 5
            )
        """ if focus_selected else ""
        if can_compare_peers:
            discovery_queries += """
                UNION ALL
                SELECT 'exclusive', client, name, focus, peer FROM buyers WHERE focus > 0 AND peer = 0
            """
        buyers = db.execute(f"""
            WITH buyers AS (
                SELECT {CLIENT_SQL} AS client, min(trim(advertiser)) AS name,
                       coalesce(sum(airtime) FILTER (WHERE trim(channel) = ?), 0) AS focus,
                       coalesce(sum(airtime) FILTER (WHERE trim(channel) <> ?), 0) AS peer
                FROM report_rows(?) {current_where} AND {CLIENT_SQL} IS NOT NULL
                GROUP BY client
            )
            SELECT 'top', client, name, focus, peer FROM (
                SELECT * FROM buyers WHERE focus + peer > 0 ORDER BY focus + peer DESC, client LIMIT 8
            )
            UNION ALL
            SELECT 'missed', client, name, focus, peer FROM (
                SELECT * FROM buyers WHERE focus = 0 AND peer > 0 ORDER BY peer DESC, client LIMIT 8
            )
            {discovery_queries}
        """, [DEFAULT_CHANNEL, DEFAULT_CHANNEL, path, *current_args]).fetchall()
        advertisers = {"top": [], "missed": []}
        focus_top = []
        exclusive = [] if can_compare_peers else None
        for group, key, name, own, peers in buyers:
            if group == "focus_top":
                focus_top.append({"name": name, "seconds": own})
            elif group == "exclusive":
                exclusive.append({"name": name, "seconds": own})
            else:
                advertisers[group].append({"key": key, "name": name, "focus": own, "peers": peers})
        for rows in advertisers.values():
            rows.sort(key=lambda row: (-(row["focus"] + row["peers"]), row["key"]))
        insights = summarize_overview(months, prior_months, latest_year, monthly, covered, selected,
                                      rankings, advertisers, DEFAULT_CHANNEL)
        focus_row = insights["focus_row"]
        total = focus_row["fct_seconds"] if focus_row else 0
        zones = []
        if total > 0:
            zone_rows = db.execute(f"""
                WITH zones AS (
                    SELECT {ZONE_SQL} AS zone, airtime FROM report_rows(?)
                    {current_where} AND trim(channel) = ?
                )
                SELECT coalesce(zone, 'Unassigned') AS name, sum(airtime) AS seconds FROM zones
                GROUP BY name HAVING sum(airtime) > 0 ORDER BY seconds DESC, name
            """, [path, *current_args, DEFAULT_CHANNEL]).fetchall()
            zones = [{"name": name, "seconds": seconds, "share": seconds / total} for name, seconds in zone_rows]
        current_cut = [month for month in months if month.year == latest_year]
        movement = None
        if focus_selected and prior_months and all((DEFAULT_CHANNEL, month) in covered for month in current_cut + prior_months):
            movement = overview_focus_movement(db, path, current_cut, prior_months, where, args, period_where, period_args)
            if not insights["comparison"]:
                movement["missed_growth"] = None
        for rows in (focus_top, exclusive or []):
            rows.sort(key=lambda row: (-row["seconds"], row["name"].casefold(), row["name"]))
        insights["discovery"] = {
            "exclusive": exclusive, "top_clients": focus_top,
            "top_client_share": sum(row["seconds"] for row in focus_top) / total if total else None,
            "zones": zones, "movement": movement,
        }
        return insights

    def overview_focus_movement(db, path, current, prior, where, args, period_where, period_args):
        current_scope = period_where.removeprefix(" WHERE ") or "TRUE"
        active, prior_active, missed, prior_missed, retained, prior_buyers, changes = db.execute(f"""
            WITH periods AS (
                SELECT unnest(?::DATE[]) AS month, unnest(?::BOOLEAN[]) AS current_period
            ), scoped AS (
                SELECT {CLIENT_SQL} AS client, trim(advertiser) AS advertiser,
                       trim(channel) = ? AS is_focus, p.current_period, airtime
                FROM report_rows(?) JOIN periods p ON report_month = p.month {where}
                AND {CLIENT_SQL} IS NOT NULL AND (NOT p.current_period OR ({current_scope}))
            ), activity AS (
                SELECT client, min(advertiser) FILTER (WHERE is_focus) AS name,
                       count(*) FILTER (WHERE current_period AND is_focus) > 0 AS active_now,
                       count(*) FILTER (WHERE NOT current_period AND is_focus) > 0 AS active_before,
                       count(*) FILTER (WHERE current_period AND NOT is_focus) > 0 AS peer_now,
                       count(*) FILTER (WHERE NOT current_period AND NOT is_focus) > 0 AS peer_before,
                       coalesce(sum(airtime) FILTER (WHERE current_period AND is_focus), 0) AS current_fct,
                       coalesce(sum(airtime) FILTER (WHERE NOT current_period AND is_focus), 0) AS prior_fct
                FROM scoped
                GROUP BY client
            )
            SELECT count(*) FILTER (WHERE active_now), count(*) FILTER (WHERE active_before),
                   count(*) FILTER (WHERE peer_now AND NOT active_now),
                   count(*) FILTER (WHERE peer_before AND NOT active_before),
                   count(*) FILTER (WHERE current_fct > 0 AND prior_fct > 0),
                   count(*) FILTER (WHERE prior_fct > 0),
                   list(struct_pack(name := name, current := current_fct, prior := prior_fct)
                        ORDER BY (current_fct > 0) DESC, greatest(current_fct, prior_fct) DESC, client)
                        FILTER (WHERE (current_fct > 0 AND prior_fct = 0) OR (prior_fct > 0 AND current_fct = 0))
            FROM activity
        """, [current + prior, [True] * len(current) + [False] * len(prior), DEFAULT_CHANNEL,
              path, *args, *period_args]).fetchone()
        clients = changes or []
        for row in clients:
            row["status"] = "New in comparison" if row["current"] > 0 else "Lapsed in comparison"
        return {
            "current": [month.strftime("%Y-%m") for month in current],
            "prior": [month.strftime("%Y-%m") for month in prior],
            "new": sum(row["current"] > 0 for row in clients),
            "lapsed": sum(row["prior"] > 0 for row in clients),
            "retention": retained / prior_buyers if prior_buyers else None,
            "active_growth": (active - prior_active) / prior_active if prior_active else None,
            "missed_growth": (missed - prior_missed) / prior_missed if prior_missed else None,
            "clients": clients,
        }

    @app.get("/api/channel-clients")
    @auth.require_login
    def channel_clients():
        if not snapshot.is_file():
            return jsonify(error="The first workbook import is still pending."), 503
        revision_id = report_revision()
        with report_db() as db:
            if request.args.get("report_year"):
                where, args, _ = aligned_year_scope(db, snapshot, request.args)
            else:
                where, args = filter_scope(request.args)
            where += (" AND " if where else " WHERE ") + "nullif(trim(channel), '') IS NOT NULL"
            rows = db.execute(f"""
                WITH scoped AS (
                    SELECT {CLIENT_SQL} AS client, trim(advertiser) AS label,
                           trim(channel) AS channel, airtime
                    FROM report_rows(?) {where}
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

    @app.get("/api/sales-opportunities")
    @auth.require_login
    def sales_opportunities():
        if not snapshot.is_file():
            return jsonify(error="The first workbook import is still pending."), 503
        revision_id = report_revision()
        params = request.args.copy()
        selected_channels = list(dict.fromkeys(params.poplist("channel")))
        custom_peers = list(dict.fromkeys(params.poplist("sales_peer")))
        if max(len(selected_channels), len(custom_peers)) > 300:
            abort(400, "Choose at most 300 values per filter.")
        requested_focus = params.get("focus", "").strip()
        mode = params.get("sales_mode", "")
        peer_source = params.get("sales_peer_source", "dashboard")
        reference = params.get("sales_reference", "yoy")
        if (mode not in {"", "single", "compare", "deck"} or peer_source not in {"dashboard", "custom"}
                or reference not in {"yoy", "previous", "custom", "none"}):
            return jsonify(error="Choose a valid Opportunities view."), 400
        if not mode:
            mode = "compare" if len(selected_channels) > 1 else "single"
        deck_channels = mode == "deck"
        period_params = request.args.copy()
        for field in list(period_params):
            if field not in (*PERIOD_FILTERS, "from", "to"):
                period_params.poplist(field)
            else:
                params.poplist(field)
        local_start, local_end = params.get("sales_from", ""), params.get("sales_to", "")
        if bool(local_start) != bool(local_end):
            return jsonify(error="Select both months for the Opportunities reporting period."), 400
        if local_start:
            period_params.setlist("from", [local_start])
            period_params.setlist("to", [local_end])
        where, args = filter_scope(params)
        month_where, month_args = filter_scope(period_params)
        tagged_period = any(period_params.getlist(field) for field in PERIOD_FILTERS)
        deck_dates = not period_params or (not tagged_period and (period_params.get("from"), period_params.get("to")) == (DECK_FROM, DECK_TO))
        exclude_combine = deck_channels and deck_dates and reference == "yoy" and not (params.getlist("master_agency") or params.getlist("sister_agency"))
        current_scope = month_where.removeprefix(" WHERE ") if tagged_period else "TRUE"
        agency = DIMENSION_SQL["master_agency"]
        combine_clause = f"AND lower(coalesce({agency}, '')) <> 'combine advertising'" if exclude_combine else ""
        path = str(snapshot)
        with report_db() as db:
            focus_choices = [channel for (channel,) in db.execute(
                """SELECT DISTINCT trim(channel) AS name FROM report_rows(?)
                WHERE nullif(trim(channel), '') IS NOT NULL ORDER BY lower(name), name""", [path]
            ).fetchall()]
            if not focus_choices:
                return jsonify(error="No channels are available in the workbook."), 400
            key_channel = None
            if not deck_channels and params.getlist("con"):
                key_where, key_args = filter_scope(MultiDict(("con", key) for key in params.getlist("con")))
                key_channels = db.execute(
                    "SELECT DISTINCT trim(channel) FROM report_rows(?)" + key_where
                    + " AND nullif(trim(channel), '') IS NOT NULL LIMIT 2",
                    [path, *key_args],
                ).fetchall()
                if len(key_channels) == 1:
                    key_channel = key_channels[0][0]
            start, end = period_params.get("from"), period_params.get("to")
            eligible = None
            if deck_channels and not period_params:
                start, end = DECK_FROM, DECK_TO
            elif tagged_period or not start or not end:
                eligible = [month for (month,) in db.execute(
                    "SELECT DISTINCT report_month FROM report_rows(?)" + month_where
                    + (" AND " if month_where else " WHERE ") + "report_month IS NOT NULL ORDER BY 1",
                    [path, *month_args],
                ).fetchall()]
                if not eligible:
                    return jsonify(error="No workbook months match these period filters."), 400
                if not tagged_period and not start and not end:
                    start = eligible[-1].isoformat()[:7]
                else:
                    start = start or eligible[0].isoformat()[:7]
                end = end or eligible[-1].isoformat()[:7]
            try:
                begin, length = parse_month_window(start, end)
                if reference == "custom":
                    reference_begin, reference_length = parse_month_window(
                        params.get("reference_from", ""), params.get("reference_to", "")
                    )
            except ValueError as error:
                return jsonify(error=str(error)), 400
            current = eligible if tagged_period else months_in_window(begin, length)
            if reference == "custom":
                previous = months_in_window(reference_begin, reference_length)
            elif reference == "previous":
                offset = current[0].year * 12 + current[0].month - 1 - len(current)
                previous = months_in_window(datetime(offset // 12, offset % 12 + 1, 1).date(), len(current))
            elif reference == "yoy":
                previous = [month.replace(year=month.year - 1) for month in current]
            else:
                previous = []
            if not deck_channels:
                if selected_channels:
                    focus_choices = [channel for channel in selected_channels if channel in focus_choices]
                else:
                    focus_choices = channels_with_fct(db, path, current, previous, where, args, current_scope,
                                                       month_args if tagged_period else [])
            default_focus = (DEFAULT_CHANNEL if DEFAULT_CHANNEL in focus_choices and (deck_channels or not selected_channels)
                             else next(iter(focus_choices), None))
            if key_channel in focus_choices and not selected_channels:
                default_focus = key_channel
            focus = requested_focus if requested_focus in focus_choices else default_focus
            peer_sets = {"dashboard": selected_channels or focus_choices, "custom": custom_peers}
            candidates = DECK_CHANNELS if deck_channels else peer_sets[peer_source] if mode == "compare" else []
            peers = [channel for channel in candidates if channel != focus] if focus else []
            scope_channels = [focus, *peers] if focus else []
            all_months = sorted(set(current + previous))
            covered = set(db.execute("""
                SELECT DISTINCT trim(channel), report_month FROM report_rows(?)
                WHERE trim(channel) IN (SELECT unnest(?)) AND report_month IN (SELECT unnest(?::DATE[]))
            """, [path, scope_channels, all_months]).fetchall())
            missing = [{"channel": channel, "month": month.isoformat()[:7]}
                       for channel in scope_channels for month in all_months if (channel, month) not in covered]
            complete_current = {channel for channel in scope_channels if all((channel, month) in covered for month in current)}
            excluded_peers = [channel for channel in peers if channel not in complete_current or focus not in complete_current]
            reporting_channels = [channel for channel in scope_channels if channel not in excluded_peers]
            compare_peers = len(reporting_channels) > 1
            trend_available = bool(previous and focus) and (not g.get("window") or g.window.prior_available) and all(
                (channel, month) in covered for channel in reporting_channels for month in all_months
            )
            scope = {"channels": reporting_channels, "current": [month.isoformat()[:7] for month in current],
                     "prior": [month.isoformat()[:7] for month in previous], "missing": missing,
                     "focus": focus, "focus_choices": focus_choices, "requested_mode": mode,
                     "compare_peers": compare_peers, "trend_available": trend_available, "excluded_peers": excluded_peers,
                     "reference": reference, "peer_source": peer_source, "requested_peers": peers,
                     "normalized_change": trend_available and len(current) != len(previous), "local_dates": bool(local_start),
                     "current_months_available": sum((focus, month) in covered for month in current),
                     "deck_channels": deck_channels, "combine_excluded": exclude_combine,
                     "channel_key_conflict": key_channel if selected_channels and key_channel not in selected_channels else None}
            rows = db.execute(f"""
                WITH scoped AS (
                    SELECT {ZONE_SQL} AS zone, {agency} AS agency, {CLIENT_SQL} AS client,
                           trim(advertiser) AS label, trim(channel) AS channel, airtime, report_month, period_side,
                           ({current_scope}) AS in_current_scope
                    FROM report_rows(?) {where} {"AND" if where else "WHERE"} trim(channel) IN (SELECT unnest(?))
                    {combine_clause} AND report_month IN (SELECT unnest(?::DATE[]))
                ), named AS (
                    SELECT *, CASE WHEN lower(coalesce(agency, '')) IN ('', 'na', 'n.a', 'n/a', '#n/a', 'unknown', 'null', '-')
                                   THEN 'Unassigned' ELSE agency END AS agency_label
                    FROM scoped
                ), by_channel AS (
                    SELECT zone, lower(agency_label) AS agency_key, min(agency_label) AS agency_name,
                           client, min(label) AS client_name, channel,
                           coalesce(sum(airtime) FILTER (WHERE coalesce(period_side,0)=0 AND in_current_scope AND report_month IN (SELECT unnest(?::DATE[]))), 0) AS current_fct,
                           coalesce(sum(airtime) FILTER (WHERE coalesce(period_side,1)=1 AND report_month IN (SELECT unnest(?::DATE[]))), 0) AS prior_fct
                    FROM named GROUP BY zone, lower(agency_label), client, channel
                )
                SELECT zone, min(agency_name) OVER (PARTITION BY agency_key), client, client_name, channel, current_fct, prior_fct
                FROM by_channel
            """, [*(month_args if tagged_period else []), path, *args, reporting_channels, all_months, current, previous]).fetchall()
        summary, opportunities = build_opportunities(rows, focus, compare_peers, trend_available, (len(current), len(previous)))
        return compressed_json(scope=scope, summary=summary if "tables/agency" in g.sections else [],
                               opportunities=opportunities if "opportunities" in g.sections else [],
                               revision=revision_id)

    @app.get("/api/sales-analysis")
    @auth.require_login
    def sales_analysis():
        if not snapshot.is_file():
            return jsonify(error="The first workbook import is still pending."), 503
        params = request.args.copy()
        government = params.get("government", "all")
        if government not in GOVERNMENT_SCOPES:
            abort(400, "Choose a valid government advertiser group.")
        government_where = {
            "all": "TRUE", "mapped": "named.government_scope IN ('central', 'state')",
            "central": "named.government_scope = 'central'", "state": "named.government_scope = 'state'",
            "review": "named.government_scope = 'review'",
        }[government]
        classification = "NULL::VARCHAR"
        government_args = []
        if government != "all":
            classification = """CASE
                WHEN lower(trim(advertiser)) IN (SELECT unnest(?::VARCHAR[])) THEN 'central'
                WHEN lower(trim(advertiser)) IN (SELECT unnest(?::VARCHAR[])) THEN 'state'
                WHEN lower(trim(client_type)) = 'govt' THEN 'review'
            END"""
            government_args = [list(CENTRAL_ADVERTISERS), list(STATE_ADVERTISERS)]
        price_scope = government in {"mapped", "central", "state"}
        channels = list(dict.fromkeys(channel.strip() for channel in params.getlist("channel") if channel.strip()))
        if len(channels) > 300:
            abort(400, "Choose at most 300 channels.")
        auto_channels = not channels
        params.setlist("channel", channels)
        clean = params.get("include_promos") != "1"
        start, end = params.pop("from", ""), params.pop("to", "")
        tags = MultiDict((field, value) for field in PERIOD_FILTERS for value in params.poplist(field))
        dates = tags.copy()
        if start:
            dates["from"] = start
        if end:
            dates["to"] = end
        date_where, date_args = filter_scope(dates)
        tag_where, tag_args = filter_scope(tags)
        where, args = filter_scope(params)
        conditions = where.removeprefix(" WHERE ") or "TRUE"
        exclusions = []
        if clean and not (params.getlist("master_agency") or params.getlist("sister_agency")):
            exclusions.append("Combine Advertising")
            conditions += """ AND lower(trim(coalesce(master_agency, ''))) <> 'combine advertising'
                AND lower(trim(coalesce(sister_agency, ''))) <> 'combine advertising'"""
        if clean and not params.getlist("inhouse"):
            exclusions.append("in-house ads")
            conditions += " AND lower(trim(coalesce(inhouse, ''))) <> 'yes'"
        if clean and not (params.getlist("promo_category") or params.getlist("promo_network")):
            exclusions.append("tagged promos")
            conditions += " AND lower(trim(coalesce(promo_category, ''))) IN ('', '-', 'na', 'n.a', 'n.a.', 'n/a', '#n/a', 'unknown', 'null')"
        path = str(snapshot)
        agency = DIMENSION_SQL["master_agency"]
        with report_db() as db:
            if dates and (tags or not start or not end):
                matched = [month for (month,) in db.execute(
                    "SELECT DISTINCT report_month FROM report_rows(?)" + date_where
                    + (" AND " if date_where else " WHERE ") + "report_month IS NOT NULL ORDER BY 1",
                    [path, *date_args],
                ).fetchall()]
                if not matched:
                    return jsonify(error="No workbook months match these period filters."), 400
                start = start or matched[0].isoformat()[:7]
                end = end or matched[-1].isoformat()[:7]
            try:
                begin, length = parse_month_window(start or DECK_FROM, end or DECK_TO)
            except ValueError as error:
                return jsonify(error=str(error)), 400
            current = matched if tags else months_in_window(begin, length)
            periods = {"prior": [month.replace(year=month.year - 1) for month in current], "current": current}
            pairs = [(period, month) for period, months in periods.items() for month in months]
            rate_months = {month.isoformat()[:7] for _, month in pairs}
            if g.get("window"):
                rate_months.update(r[0].isoformat()[:7] for r in g.window.rows)
            rate_channels = set(channels)
            rate_channels.update(s for s,v in g.get("channel_names",{}).items() if v in rate_channels)
            rates = [
                tuple(row) for row in g.db.execute(
                    "SELECT month, channel, government_scope, rate_paise FROM government_fct_rates"
                )
                if row["month"] in rate_months and (auto_channels or row["channel"] in rate_channels)
                and (government == "mapped" or row["government_scope"] == government)
            ] if price_scope else []
            rate_join = ""
            rate_columns = []
            eligible_airtime = "coalesce(sum(airtime) FILTER (WHERE airtime > 0), 0)"
            valuation = f"{eligible_airtime}, 0, 0" if price_scope else "0, 0, 0"
            if rates:
                rate_join = """LEFT JOIN (
                    SELECT unnest(?::VARCHAR[]) AS month, unnest(?::VARCHAR[]) AS channel,
                           unnest(?::VARCHAR[]) AS government_scope, unnest(?::BIGINT[]) AS rate_paise
                ) rates ON strftime(named.month, '%Y-%m') = rates.month AND named.original_channel = rates.channel
                       AND named.government_scope = rates.government_scope"""
                rate_columns = [list(column) for column in zip(*rates)]
                valuation = f"""{eligible_airtime},
                    coalesce(sum(airtime) FILTER (WHERE airtime > 0 AND rate_paise IS NOT NULL), 0),
                    coalesce(sum(airtime::DOUBLE * rate_paise / 1000)
                        FILTER (WHERE airtime > 0 AND rate_paise IS NOT NULL), 0)"""
            rows = db.execute(f"""
                WITH periods AS (
                    SELECT unnest(?::VARCHAR[]) AS period, unnest(?::DATE[]) AS month
                ), scoped AS (
                    SELECT p.period, {agency} AS agency, {CLIENT_SQL} AS client, trim(advertiser) AS name,
                           trim(channel) AS channel, original_channel, airtime, actual_month AS month, {classification} AS government_scope
                    FROM report_rows(?) JOIN periods p ON report_month = p.month
                    AND (period_side IS NULL OR (period_side=1)=(p.period='prior'))
                    WHERE nullif(trim(channel), '') IS NOT NULL AND {conditions}
                    AND (p.period = 'prior' OR ({tag_where.removeprefix(' WHERE ') or 'TRUE'}))
                ), named AS (
                    SELECT *, CASE WHEN lower(coalesce(agency, '')) IN ('', 'na', 'n.a', 'n/a', '#n/a', 'unknown', 'null', '-')
                                   THEN 'Unassigned' ELSE agency END AS agency_label
                    FROM scoped
                )
                SELECT period, lower(agency_label), min(agency_label), client, min(name), named.channel,
                       coalesce(sum(airtime), 0), {valuation}
                FROM named {rate_join}
                WHERE {government_where}
                GROUP BY period, lower(agency_label), client, named.channel
            """, [[period for period, _ in pairs], [month for _, month in pairs], *government_args,
                  path, *args, *tag_args, *rate_columns]).fetchall()
            if auto_channels:
                channels = sorted({row[5] for row in rows}, key=lambda channel: (channel.casefold(), channel))
            covered = set(db.execute("""
                SELECT DISTINCT trim(channel), report_month FROM report_rows(?)
                WHERE trim(channel) IN (SELECT unnest(?)) AND report_month IN (SELECT unnest(?::DATE[]))
            """, [path, channels, sorted(set(periods["prior"] + current))]).fetchall())
        focus = params.get("focus")
        if focus not in channels:
            focus = DEFAULT_CHANNEL if DEFAULT_CHANNEL in channels else next(iter(channels), None)
        benchmark = params.get("benchmark")
        if benchmark not in channels or benchmark == focus:
            benchmark = None
        coverage = {}
        for period, months in periods.items():
            availability = {channel: sum((channel, month) in covered for month in months) for channel in channels}
            coverage[period] = {
                "months": [month.isoformat()[:7] for month in months], "covered": availability,
                "complete": all(value == len(months) for value in availability.values())
                            and (not g.get("window") or (g.window.prior_available if period == "prior" else g.window.available)),
            }
        scorecard, advertisers, agencies = (aggregate_sales_analysis(rows, channels, coverage, focus, benchmark, price_scope)
                                           if rows else ([], [], []))
        return compressed_json(channels=channels, focus=focus, benchmark=benchmark, auto_channels=auto_channels,
                               clean=clean, exclusions=exclusions, periods=coverage,
                               scorecard=scorecard if "tables/channel" in g.sections else [],
                               advertisers=advertisers if "tables/advertiser" in g.sections else [],
                               agencies=agencies if "tables/agency" in g.sections else [],
                               government_scope=government, price_scope=price_scope,
                               revision=report_revision())

    @app.get("/api/sales-growth/<section>")
    @auth.require_login
    def sales_growth(section):
        if section not in GROUP_FIELDS:
            abort(404)
        if not snapshot.is_file():
            return jsonify(error="The first workbook import is still pending."), 503
        params = request.args.copy()
        group = params.getlist("key")
        if group and (len(group) != len(GROUP_FIELDS[section]) or any(len(item) > 1000 for item in group)):
            abort(400, "Choose a valid report row.")
        channels = list(dict.fromkeys(value.strip() for value in params.poplist("channel") if value.strip()))
        if len(channels) > 300:
            abort(400, "Choose at most 300 channels.")
        auto_channels = not channels
        section_fields = {"category": ("category_name", "zone"), "agency": ("master", "sister", "zone")}.get(section, ())
        scope_params = MultiDict((field, value) for field in (*PERIOD_FILTERS, "from", "to") for value in params.poplist(field))
        period_where, period_args = filter_scope(scope_params)
        tagged_params = MultiDict((field, value) for field in PERIOD_FILTERS for value in scope_params.getlist(field))
        tagged_where, tagged_args = filter_scope(tagged_params)
        period_condition = tagged_where.removeprefix(" WHERE ") or "TRUE"
        brand_values = params.poplist("brand") if section == "brand" else []
        where, args = filter_scope(params)
        brand_where, brand_args = filter_scope(MultiDict(("brand", value) for value in brand_values))
        brand_condition = brand_where.removeprefix(" WHERE ") or "TRUE"
        path = str(snapshot)
        dimensions = {
            "category_name": f"coalesce({known('category')}, 'Unassigned')", "zone": ZONE_SQL,
            "master": f"coalesce({known(DIMENSION_SQL['master_agency'])}, 'Unassigned')",
            "sister": f"coalesce({known(DIMENSION_SQL['sister_agency'])}, 'Unassigned')",
        }
        dimensions = "".join(f", {dimensions[field]} AS {field}" for field in section_fields)
        include_brand = section in {"brand", "category", "agency"}
        fact_options = ", ".join(("client", "lower(brand_name)", "channel", "period", "selected_brand", *section_fields))
        label_columns = ", ".join(section_fields)
        key_fields = {
            "category": ("lower(category_name)", "lower(zone)"),
            "agency": ("lower(master)", "lower(sister)", "lower(zone)"),
            "brand": ("client", "lower(brand_name)"), "movement": ("client",),
            "monthly": ("client",), "overlap": (),
        }[section]
        key_where = (" AND ".join(f"{key} = ?" for key in key_fields) if group else "") or "TRUE"
        key_args = group if key_fields else []
        fact_period = "strftime(p.month, '%Y-%m')" if section == "monthly" else "p.period"
        with report_db() as db:
            available = [month for (month,) in db.execute(
                "SELECT DISTINCT report_month FROM report_rows(?)" + period_where
                + (" AND " if period_where else " WHERE ") + "report_month IS NOT NULL ORDER BY 1",
                [path, *period_args],
            ).fetchall()]
            if not available:
                return jsonify(error="No workbook months match the selected period."), 400
            start = scope_params.get("from") or available[0].isoformat()[:7]
            end = scope_params.get("to") or available[-1].isoformat()[:7]
            try:
                first, length = parse_month_window(start, end)
            except ValueError as error:
                return jsonify(error=str(error)), 400
            current = available if tagged_params else months_in_window(first, length)
            if section == "movement" and not g.get("window"):
                # Compare only the latest selected year with its matching months in the previous year.
                year = available[-1].year
                current = [month for month in current if month.year == year]
            prior = [month.replace(year=month.year - 1) for month in current] if section == "movement" else []
            pairs = [("current", month) for month in current] + [("prior", month) for month in prior]
            if auto_channels:
                channels = channels_with_fct(db, path, current, prior, where, args,
                                             f"({period_condition}) AND ({brand_condition})", [*tagged_args, *brand_args])
            focus = params.get("focus")
            if focus not in channels:
                focus = DEFAULT_CHANNEL if DEFAULT_CHANNEL in channels else next(iter(channels), None)
            if section == "overlap" and group and (group[0] not in channels or group[0] == focus):
                abort(400, "Choose a peer from the report.")
            coverage_pairs = db.execute("""
                SELECT DISTINCT trim(channel), report_month FROM report_rows(?)
                WHERE trim(channel) IN (SELECT unnest(?)) AND report_month IN (SELECT unnest(?::DATE[]))
            """, [path, channels, sorted({month for _, month in pairs})]).fetchall()
            covered = set(coverage_pairs)
            coverage = {
                label: {channel: sum((channel, month) in covered for month in months) for channel in channels}
                for label, months in (("current", current), ("prior", prior))
            }
            complete = {"current": all(value == len(current) for value in coverage["current"].values()),
                        "prior": all(value == len(prior) for value in coverage["prior"].values())}
            if section == "movement" and g.get("window"):
                complete["prior"] = complete["prior"] and g.window.prior_available
            facts = db.execute(f"""
                WITH periods AS (
                    SELECT unnest(?::VARCHAR[]) AS period, unnest(?::DATE[]) AS month
                ), scoped AS (
                    SELECT {CLIENT_SQL} AS client, trim(advertiser) AS advertiser_name,
                           {known('brand') if include_brand else 'NULL::VARCHAR'} AS brand_name,
                           trim(channel) AS channel, airtime, {fact_period} AS period, ({brand_condition}) AS selected_brand
                           {dimensions}
                    FROM report_rows(?) JOIN periods p ON report_month = p.month
                    AND (period_side IS NULL OR (period_side=1)=(p.period='prior'))
                    {where} {"AND" if where else "WHERE"} trim(channel) IN (SELECT unnest(?))
                    AND (p.period = 'prior' OR ({period_condition}))
                )
                SELECT {label_columns + ',' if label_columns else ''} client, min(advertiser_name),
                       lower(brand_name), min(brand_name), channel, period, sum(airtime), selected_brand
                FROM scoped WHERE {key_where}
                GROUP BY {fact_options}
            """, [[period for period, _ in pairs], [month for _, month in pairs], *brand_args,
                  path, *args, channels, *tagged_args, *key_args]).fetchall()
        width = len(section_fields)
        facts = [(row[:width], *row[width:]) for row in facts]
        current_months = [month.isoformat()[:7] for month in current]
        metadata = {}
        if section == "overlap":
            complete_channels = {channel: count == len(current) for channel, count in coverage["current"].items()}
            rows = advertiser_overlap(facts, focus, channels, complete_channels, group)
        elif section == "monthly":
            covered_months = {(channel, month.isoformat()[:7]) for channel, month in covered}
            available_months = {month for _, month in covered_months}
            metadata["comparable_months"] = [month for month in current_months if channels
                                             and all((channel, month) in covered_months for channel in channels)]
            metadata["included_months"] = ([month for month in current_months if month in available_months]
                                           if auto_channels else metadata["comparable_months"])
            rows = monthly_buying(facts, focus, channels, current_months, covered_months,
                                  metadata["included_months"], group, auto_channels)
        else:
            rows = growth_report(facts, section, focus, channels, complete, drill=tuple(group) if group else None)
        return compressed_json(rows=rows, channels=channels, focus=focus, auto_channels=auto_channels,
                               periods={"current": current_months, "prior": [month.isoformat()[:7] for month in prior]},
                               coverage=coverage, complete=complete, revision=report_revision(),
                               **metadata)

    @app.get("/api/advertiser-channels")
    @auth.require_login
    def advertiser_channels():
        if not snapshot.is_file():
            return jsonify(error="The first workbook import is still pending."), 503
        client = request.args.get("client", "").strip().lower()
        if not client or len(client) > 1000:
            return jsonify(error="Choose an advertiser."), 400
        with report_db() as db:
            if request.args.get("report_year"):
                where, args, _ = aligned_year_scope(db, snapshot, request.args)
            else:
                where, args = filter_scope(request.args)
            rows = db.execute(f"""
                WITH scoped AS (
                    SELECT {CLIENT_SQL} AS client, nullif(trim(channel),'') AS channel, airtime
                    FROM report_rows(?) {where}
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
        revision_id = report_revision()
        where, args = filter_scope(request.args)
        with report_db() as db:
            rows = db.execute(f"""
                WITH scoped AS (
                    SELECT {ZONE_SQL} AS region,
                           nullif(trim(channel),'') AS channel, airtime, {CLIENT_SQL} AS client
                    FROM report_rows(?) {where}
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
        with report_db() as db:
            if request.args.get("report_year"):
                where, args, _ = aligned_year_scope(db, snapshot, request.args)
            else:
                where, args = filter_scope(request.args)
            total, = db.execute(f"""
                SELECT coalesce(sum(airtime),0) FROM report_rows(?) {where}
                {"AND" if where else "WHERE"} ({ZONE_SQL}) = ? AND nullif(trim(channel),'') IS NOT NULL
            """, [str(snapshot), *args, zone]).fetchone()
            rows = db.execute(f"""
                WITH scoped AS (
                    SELECT {CLIENT_SQL} AS client, trim(advertiser) AS label, airtime,
                           nullif(trim(channel),'') AS channel
                    FROM report_rows(?) {where} {"AND" if where else "WHERE"} ({ZONE_SQL}) = ?
                )
                SELECT min(label), sum(airtime), count(DISTINCT channel), count(*) OVER ()
                FROM scoped WHERE client IS NOT NULL AND channel IS NOT NULL
                GROUP BY client ORDER BY 2 DESC, 1 LIMIT 25
            """, [str(snapshot), *args, zone]).fetchall()
        return jsonify(advertisers=[{"name": name, "seconds": seconds, "channels": channels,
                                     "share": seconds / total if total else None}
                                    for name, seconds, channels, _ in rows],
                       count=rows[0][3] if rows else 0)

    @app.get("/api/zone-channels")
    @auth.require_login
    def zone_channels():
        if not snapshot.is_file():
            return jsonify(error="The first workbook import is still pending."), 503
        revision_id = report_revision()
        yearly = request.args.get("years") == "1"
        report_year = "year(report_month)" if yearly else "NULL::BIGINT"
        periods = {}
        with report_db() as db:
            if yearly:
                where, args, periods = aligned_year_scope(db, snapshot, request.args)
            else:
                where, args = filter_scope(request.args)
            rows = db.execute(f"""
                WITH scoped AS (
                    SELECT {report_year} AS report_year, {ZONE_SQL} AS zone, nullif(trim(channel), '') AS channel,
                           airtime, {CLIENT_SQL} AS client
                    FROM report_rows(?) {where}
                )
                SELECT report_year, zone, channel, coalesce(sum(airtime), 0), count(DISTINCT client)
                FROM scoped WHERE channel IS NOT NULL GROUP BY report_year, zone, channel
            """, [str(snapshot), *args]).fetchall()
        by_year, year_totals = {}, {}
        for year, zone, channel, seconds, clients in rows:
            by_year.setdefault(year, {}).setdefault(zone, {})[channel] = (seconds, clients)
            totals = year_totals.setdefault(year, {})
            totals[channel] = totals.get(channel, 0) + seconds
        latest = max(year_totals) if yearly and year_totals else None
        totals = year_totals.get(latest, {})
        selected = list(dict.fromkeys(channel for channel in request.args.getlist("channel") if channel))
        matching_channels = {channel for year in year_totals.values() for channel in year}
        channels = selected or sorted(matching_channels, key=lambda name: (-totals.get(name, 0), name.casefold(), name))
        payload = {"channels": channels, "auto_selected": not bool(selected), "matching_channels": len(matching_channels),
                   "latest_year": latest, "revision": revision_id}
        reports = {}
        for year, zones in by_year.items():
            comparable = yearly and year - 1 in periods and all(
                periods[y].get("aligned", True) and periods[y]["covered"] == periods[y]["expected"]
                for y in (year, year - 1)
            )
            previous = by_year.get(year - 1, {}) if comparable else {}
            results = []
            for zone, values in zones.items():
                if not any(channel in values for channel in channels):
                    continue
                total = sum(values.get(channel, (0, 0))[0] for channel in channels)
                cells = []
                for channel in channels:
                    seconds, clients = values.get(channel, (0, 0))
                    cell = {"seconds": seconds, "clients": clients, "share": seconds / total if total else None}
                    if yearly:
                        prior = previous.get(zone, {}).get(channel, (0, 0))[0]
                        cell["growth"] = (seconds - prior) / prior if prior > 0 else None
                    cells.append(cell)
                results.append({"name": zone, "cells": cells})
            reports[year] = results
        if yearly:
            return compressed_json(**payload, years=[
                {"year": year, **periods[year], "zones": reports[year]} for year in sorted(reports) if reports[year]
            ])
        return compressed_json(**payload, zones=reports.get(None, []))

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
        with report_db() as db:
            rows = db.execute(f"""
                SELECT {selection} AS label
                FROM report_rows(?) {where}
                {grouping}
                ORDER BY lower(label) {order}, label {order} LIMIT 101 OFFSET ?
            """, [str(snapshot), *args, query, offset]).fetchall()
        return jsonify(values=[row[0] for row in rows[:100]], more=len(rows) > 100)

    @app.get("/admin/fct-rate-template")
    @auth.require_admin
    def fct_rate_template():
        content = (",".join(RATE_FIELDS) + "\r\n").encode("utf-8")
        return send_file(BytesIO(content), mimetype="text/csv", as_attachment=True,
                         download_name="adex-government-fct-rate-card.csv")

    @app.route("/admin", methods=["GET", "POST"])
    @auth.require_login
    def admin():
        nonlocal import_process
        manager = app.config.get("WORKBOOK_ADMIN")
        tab = request.args.get("tab", "uploads")
        control = app.extensions.get("adex_control")
        if g.user["role"] != "admin" and not (manager and g.get("uploader") and tab=="uploads" and request.method=="GET"):
            abort(403)
        if control:
            if tab == "access":
                return control.manage()
            if tab in {"channels","dates"}:
                return control.catalog.page(tab)
            if tab == "gaps" and request.method == "GET":
                return control.catalog.gaps()
            if tab == "activity" and request.method == "GET":
                return control.journal.page(g.db, g.user["username"])
            if tab == "system" and request.method == "GET":
                return control.system()
            if request.method == "POST" and (tab != "rates" or request.form.get("operation") != "upload_fct_rates"):
                abort(400)
            if tab not in {"rates","uploads"}:
                abort(404)
        if manager and request.method == "GET" and tab not in {"access", "rates"}:
            return manager.page()
        if request.method == "POST":
            op = request.form.get("operation")
            email = auth.normalize_email(request.form.get("email", ""))
            password = request.form.get("password", "")
            if op == "refresh":
                if manager:
                    abort(400)
                with import_lock:
                    if import_process is not None and import_process.poll() is None:
                        message = "A refresh is already running."
                    else:
                        with (directory / "import.log").open("a", encoding="utf-8") as log:
                            import_process = subprocess.Popen(
                                [sys.executable, "-u", "-m", "preview_8850.import_data",
                                 "--source", str(workbook), "--output", str(snapshot)],
                                stdout=log, stderr=subprocess.STDOUT, cwd=ROOT,
                                creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0),
                            )
                        message = "Refresh started. The dashboard will use the new snapshot after validation."
            elif op == "upload_fct_rates":
                upload = request.files.get("rate_card")
                saved = False
                if not snapshot.is_file() or not upload or not upload.filename:
                    message = "Select a rate-card CSV after the first workbook import."
                else:
                    with duckdb.connect(config={"threads": 1}) as db:
                        channels = [channel for (channel,) in db.execute("""
                            SELECT DISTINCT trim(channel) FROM read_parquet(?) WHERE nullif(trim(channel), '') IS NOT NULL
                        """, [str(snapshot)]).fetchall()]
                    try:
                        rates = parse_rate_card(upload.read(), channels)
                    except ValueError as error:
                        message = str(error)
                    else:
                        with g.db:
                            if control:
                                control.log_rates(g.db, g.user["username"], upload.filename, rates)
                            g.db.executemany("""
                                INSERT INTO government_fct_rates VALUES (?, ?, ?, ?, ?)
                                ON CONFLICT(month, channel, government_scope) DO UPDATE SET
                                    rate_paise = excluded.rate_paise, source_reference = excluded.source_reference
                            """, rates)
                            if not control:
                                auth.audit(g.db, g.user["username"], "adex_upload_fct_rates")
                        saved = True
                        message = f"Approved rates saved for {len(rates)} channel, month and group combinations."
                if control and not saved:
                    control.journal.event(g.user["username"], "rate_upload", upload.filename if upload else "",
                                          "rejected", message)
            elif auth.valid_email(email) and op in {"add", "reset", "disable", "enable", "sections"}:
                reset_self = False
                with g.db:
                    g.db.execute("BEGIN IMMEDIATE")
                    account = g.db.execute("SELECT role FROM users WHERE username=?", (email,)).fetchone()
                    selected = set(request.form.getlist("section"))
                    if op in {"add", "sections"}:
                        if not selected or not selected <= ALL_SECTIONS:
                            message = "Select at least one valid section. To block all access, disable the viewer."
                        elif op == "add" and (account or not 8 <= len(password) <= auth.MAX_PASSWORD_LENGTH):
                            message = "Use a new viewer email and a password of 8 to 256 characters."
                        elif op == "sections" and (not account or account["role"] != "viewer"):
                            message = "Section access can only be set for viewers."
                        else:
                            if op == "add":
                                g.db.execute("INSERT INTO users VALUES (?, ?, 'viewer')", (email, generate_password_hash(password)))
                            grants = " ".join(sorted(selected))
                            g.db.execute("""INSERT INTO adex_viewer_access(username,sections) VALUES (?,?)
                                            ON CONFLICT(username) DO UPDATE SET sections=excluded.sections""", (email, grants))
                            if op == "sections":
                                g.db.execute("DELETE FROM sessions WHERE username=?", (email,))
                            message = "Viewer created." if op == "add" else "Access saved for " + email + ". They must sign in again."
                            auth.audit(g.db, g.user["username"], f"adex_{op} {email} {grants}")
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
                    if op not in {"add", "sections"}:
                        auth.audit(g.db, g.user["username"], f"adex_{op} {email} {message}")
                if reset_self:
                    session.clear()
                    return redirect(url_for("login"), code=303)
            else:
                message = "Check the account email and requested action."
            session["admin_feedback"] = message
            if manager:
                return redirect(url_for("admin", tab="rates" if op == "upload_fct_rates" else "access"), code=303)
            return redirect(url_for("admin"), code=303)
        message = session.pop("admin_feedback", "")
        accounts = g.db.execute("""
            SELECT username,role,sections,username IN (SELECT username FROM disabled_viewers) AS disabled
            FROM users LEFT JOIN adex_viewer_access USING(username) ORDER BY role,username
        """).fetchall()
        imported = snapshot.stat().st_mtime if snapshot.is_file() else None
        timestamp = datetime.fromtimestamp(imported, timezone(timedelta(hours=5, minutes=30))).strftime("%d %b %Y, %H:%M IST") if imported else ""
        import_status = import_process.poll() if import_process is not None else None
        rate_count = g.db.execute("SELECT count(*) FROM government_fct_rates").fetchone()[0]
        return render_template("admin.html", tab=tab if manager else None, csrf=session["csrf"], accounts=accounts, message=message, rate_count=rate_count,
                               sections=SECTIONS, viewer_sections=viewer_sections,
                               timestamp=timestamp, import_status=import_status,
                               refreshing=import_process is not None and import_status is None)

    return app
