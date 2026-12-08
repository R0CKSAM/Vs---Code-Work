"""Private YouTube concurrency dashboard."""

import argparse
from contextlib import closing
import csv
from datetime import date, datetime, timedelta
from functools import wraps
from getpass import getpass
import hashlib
import io
import os
from pathlib import Path
import re
import secrets
import sqlite3
from threading import Lock, Timer
from time import monotonic, time
from urllib.parse import urlsplit

from flask import Flask, Response, abort, flash, g, jsonify, redirect, render_template, request, send_file, session, url_for
from werkzeug.exceptions import HTTPException
from werkzeug.security import check_password_hash, generate_password_hash

from archive import Archive, IST, chart_band
from insights import Insights, TABS

ROOT = Path(__file__).resolve().parent
ARCHIVE = r"Z:\Veto Logs Backup\DO NOT DELETE\source=Youtube"
SESSION_SECONDS = 8 * 3600
LOGIN_WINDOW = 15 * 60
MAX_PASSWORD_ATTEMPTS = 8
SHARE_DETAILS_TTL = 60
MIN_PASSWORD_LENGTH = 8
MAX_PASSWORD_LENGTH = 256
HISTORICAL_SNAPSHOT_TTL = 60
HISTORICAL_SNAPSHOT_ENTRIES = 1_000_000
PROGRESS_ID = re.compile(r"[0-9a-f]{32}")
REPORT_CLOCK = re.compile(r"(?:[01][0-9]|2[0-3]):[0-5][0-9]")
SUPER_ADMIN_EMAIL = "smarth.sarin@vetostreaming.com"
EMAIL_PATTERN = re.compile(
    r"[a-z0-9!#$%&'*+/=?^_`{|}~-]+(?:\.[a-z0-9!#$%&'*+/=?^_`{|}~-]+)*"
    r"@(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?"
)
ACTIVE_SESSION = """
    FROM sessions s JOIN users u USING(username)
    WHERE s.token=? AND s.expires>?
      AND (?=0 OR u.role='viewer')
      AND NOT EXISTS (SELECT 1 FROM disabled_viewers d WHERE d.username=u.username)
"""
STATIC_ENDPOINTS = {"static", "veto_logo", "chart_library", "calendar_library"}


def normalize_email(value):
    return value.strip().casefold()


def valid_email(value):
    return (len(value) <= 254 and len(value.partition("@")[0]) <= 64
            and EMAIL_PATTERN.fullmatch(value) is not None)


def connect(path):
    db = sqlite3.connect(path, timeout=10)
    db.row_factory = sqlite3.Row
    db.execute("PRAGMA foreign_keys = ON")
    return db


def initialize(directory):
    directory.mkdir(parents=True, exist_ok=True)
    key = directory / "session.key"
    if not key.exists():
        with key.open("x", encoding="ascii") as handle:
            handle.write(secrets.token_hex(32))
    path = directory / "accounts.sqlite3"
    with closing(connect(path)) as db:
        db.executescript("""
            CREATE TABLE IF NOT EXISTS users (
                username TEXT PRIMARY KEY, password TEXT NOT NULL,
                role TEXT NOT NULL CHECK (role IN ('admin', 'viewer'))
            );
            CREATE TABLE IF NOT EXISTS sessions (
                token TEXT PRIMARY KEY, username TEXT NOT NULL REFERENCES users(username),
                expires REAL NOT NULL
            );
            CREATE TABLE IF NOT EXISTS disabled_viewers (
                username TEXT PRIMARY KEY REFERENCES users(username)
            );
            CREATE TABLE IF NOT EXISTS audit (
                id INTEGER PRIMARY KEY, time REAL NOT NULL, user TEXT, event TEXT NOT NULL
            );
            CREATE TABLE IF NOT EXISTS login_failures (client TEXT NOT NULL, time REAL NOT NULL);
            CREATE INDEX IF NOT EXISTS login_client ON login_failures(client, time);
        """)
        migrate_default_admin(db)
    return path, key.read_text(encoding="ascii")


def digest(value):
    return hashlib.sha256(value.encode("ascii")).hexdigest()


def audit(db, username, event):
    db.execute("INSERT INTO audit(time, user, event) VALUES (?, ?, ?)", (time(), username, event))


def migrate_default_admin(db):
    with db:
        db.execute("BEGIN IMMEDIATE")
        legacy = db.execute("SELECT 1 FROM users WHERE username='admin' AND role='admin'").fetchone()
        if not legacy:
            return
        if db.execute("SELECT 1 FROM users WHERE username=?", (SUPER_ADMIN_EMAIL,)).fetchone():
            raise RuntimeError("Default admin migration cannot proceed because its email is already in use.")
        db.execute("PRAGMA defer_foreign_keys=ON")
        db.execute("UPDATE users SET username=? WHERE username='admin'", (SUPER_ADMIN_EMAIL,))
        db.execute("UPDATE sessions SET username=? WHERE username='admin'", (SUPER_ADMIN_EMAIL,))
        db.execute("UPDATE disabled_viewers SET username=? WHERE username='admin'", (SUPER_ADMIN_EMAIL,))
        audit(db, SUPER_ADMIN_EMAIL, "default_admin_email_migrated")


def require_login(function):
    @wraps(function)
    def protected(*args, **kwargs):
        if g.user is None:
            if request.path.startswith("/api/"):
                abort(401)
            return redirect(url_for("login"))
        return function(*args, **kwargs)
    return protected


def require_admin(function):
    @wraps(function)
    @require_login
    def protected(*args, **kwargs):
        if g.user["role"] != "admin":
            abort(403)
        return function(*args, **kwargs)
    return protected


def bucket_series(points, band):
    result = []
    for start in range(0, len(points), band):
        bucket = points[start:start + band]
        measured = [entry for entry in bucket if entry[1] is not None]
        peak = max(measured, key=lambda entry: entry[1], default=None)
        result.append([bucket[0][0].isoformat(timespec="minutes"), peak[1] if peak else None,
                       peak[2] if peak else 0])
    return result


def channel_summaries(minutes, start, day_count):
    daily = [[0, 0, 0] for _ in range(day_count)]
    hourly = [[0, 0, 0] for _ in range(24)]
    for stamp, viewers in minutes.items():
        for bucket in (daily[(stamp.date() - start).days], hourly[stamp.hour]):
            bucket[0] += viewers
            bucket[1] = max(bucket[1], viewers)
            bucket[2] += 1

    return {
        name: [{"average": total / count, "peak": peak, "minutes": count} if count else None
               for total, peak, count in buckets]
        for name, buckets in (("daily", daily), ("hourly", hourly))
    }


def create_app(directory=ROOT / "instance", archive_root=ARCHIVE, secure=False, *, viewer_only=False):
    if viewer_only and not secure:
        raise ValueError("The viewer-only listener requires HTTPS.")
    database, secret = initialize(Path(directory))
    archive = Archive(archive_root)
    insights = Insights(archive)
    app = Flask(__name__, static_folder="static", template_folder="templates")
    share_origin = os.getenv("YT_DASH_SHARE_ORIGIN", "").strip().rstrip("/")
    if share_origin:
        url = urlsplit(share_origin)
        if (url.scheme != "https" or not url.hostname or url.username is not None
                or url.path or url.query or url.fragment):
            raise ValueError("YT_DASH_SHARE_ORIGIN must be an HTTPS origin.")
    share_details = {}
    share_lock = Lock()
    snapshot_lock = Lock()
    historical_snapshot = None
    progress_lock = Lock()
    progress_by_request = {}

    def track_report_progress(function):
        @wraps(function)
        def tracked(*args, **kwargs):
            progress_id = request.args.get("progress")
            if progress_id is None:
                return function(*args, **kwargs)
            if not PROGRESS_ID.fullmatch(progress_id):
                abort(400, description="Invalid report progress ID.")
            key = digest(session["token"]), progress_id
            started = monotonic()
            with progress_lock:
                if key in progress_by_request:
                    abort(409, description="This report is already running.")
                progress_by_request[key] = started, 0, 0

            def update(completed, total):
                with progress_lock:
                    progress_by_request[key] = started, completed, total

            try:
                return function(*args, progress=update, **kwargs)
            finally:
                with progress_lock:
                    del progress_by_request[key]

        return tracked

    def expire_share_details(token, receipt):
        with share_lock:
            if share_details.get(token, {}).get("receipt") == receipt:
                del share_details[token]
    app.config.update(
        SECRET_KEY=secret, SESSION_COOKIE_NAME="yt_dash_viewer_session" if viewer_only else "yt_dash_session",
        SESSION_COOKIE_HTTPONLY=True, SESSION_COOKIE_SAMESITE="Strict",
        SESSION_COOKIE_SECURE=secure, MAX_CONTENT_LENGTH=16 * 1024,
        TRUSTED_HOSTS=os.getenv("YT_DASH_TRUSTED_HOSTS", "127.0.0.1,localhost").split(","),
    )

    @app.before_request
    def load_user():
        if viewer_only and not request.is_secure:
            abort(403)
        if request.endpoint in {"static", "veto_logo"}:
            return
        g.db = connect(database)
        token = session.get("token")
        g.user = g.db.execute("SELECT u.username, u.role " + ACTIVE_SESSION,
                              (digest(token), time(), viewer_only)).fetchone() if token else None
        if request.method == "POST":
            supplied = request.form.get("csrf", "")
            expected = session.get("csrf", "")
            if not expected or not secrets.compare_digest(supplied.encode(), expected.encode()):
                abort(403)

    @app.teardown_appcontext
    def close_db(_error):
        if "db" in g:
            g.db.close()

    @app.after_request
    def headers(response):
        response.headers["Content-Security-Policy"] = (
            "default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data:; "
            "connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'"
        )
        response.headers["X-Content-Type-Options"] = "nosniff"
        response.headers["X-Frame-Options"] = "DENY"
        response.headers["Referrer-Policy"] = "no-referrer"
        if request.endpoint in STATIC_ENDPOINTS and response.status_code in (200, 304):
            response.headers["Cache-Control"] = "private, no-cache"
        else:
            response.headers["Cache-Control"] = "no-store"
        if secure:
            response.headers["Strict-Transport-Security"] = "max-age=31536000"
        return response

    @app.errorhandler(OSError)
    def archive_unavailable(error):
        app.logger.error("YouTube archive read failed", exc_info=error)
        return jsonify(error="The YouTube archive is temporarily unavailable. Try again shortly."), 503

    @app.errorhandler(HTTPException)
    def request_error(error):
        if request.path.startswith("/api/"):
            return jsonify(error=error.description), error.code
        return error

    @app.route("/login", methods=["GET", "POST"])
    def login():
        if g.user is not None:
            return redirect(url_for("dashboard"))
        error, status = "", 200
        if request.method == "POST":
            client = request.remote_addr or "local"
            now = time()
            login_name = normalize_email(request.form.get("email", ""))
            password = request.form.get("password", "")
            with g.db:
                g.db.execute("DELETE FROM login_failures WHERE time<?", (now - LOGIN_WINDOW,))
                attempts = g.db.execute(
                    "SELECT count(*) FROM login_failures WHERE client=?", (client,)
                ).fetchone()[0]
                if attempts >= MAX_PASSWORD_ATTEMPTS:
                    error, status = "Too many attempts. Try again in 15 minutes.", 429
                else:
                    user = g.db.execute("""
                        SELECT * FROM users u WHERE username=?
                        AND (?=0 OR u.role='viewer')
                        AND NOT EXISTS (SELECT 1 FROM disabled_viewers d WHERE d.username=u.username)
                    """, (login_name, viewer_only)).fetchone() if valid_email(login_name) else None
                    if user and len(password) <= MAX_PASSWORD_LENGTH and check_password_hash(user["password"], password):
                        token = secrets.token_urlsafe(32)
                        g.db.execute("DELETE FROM sessions WHERE expires<=?", (now,))
                        g.db.execute("DELETE FROM login_failures WHERE client=?", (client,))
                        g.db.execute("INSERT INTO sessions VALUES (?, ?, ?)",
                                     (digest(token), login_name, now + SESSION_SECONDS))
                        audit(g.db, login_name, "sign_in")
                        session.clear()
                        session.update(token=token, csrf=secrets.token_urlsafe(32))
                        return redirect(url_for("dashboard"))
                    g.db.execute("INSERT INTO login_failures VALUES (?, ?)", (client, now))
                    audit(g.db, login_name if user else None, "sign_in_failed")
                    error, status = "Check your email and password.", 401
        return render_template("login.html", csrf=session.setdefault("csrf", secrets.token_urlsafe(32)),
                               error=error, password_max_length=MAX_PASSWORD_LENGTH), status

    @app.post("/logout")
    @require_login
    def logout():
        with share_lock:
            share_details.pop(digest(session["token"]), None)
        with g.db:
            g.db.execute("DELETE FROM sessions WHERE token=?", (digest(session["token"]),))
            audit(g.db, g.user["username"], "sign_out")
        session.clear()
        return redirect(url_for("login"))

    def can_view_insight(tab):
        return tab != "health" or g.user["role"] == "admin"

    @app.get("/")
    @require_login
    def dashboard():
        visible_tabs = {key: label for key, label in TABS.items() if can_view_insight(key)}
        return render_template("dashboard.html", csrf=session["csrf"], user=dict(g.user), insight_tabs=visible_tabs)

    @app.route("/account/password", methods=["GET", "POST"])
    @require_login
    def change_password():
        username = g.user["username"]
        if request.method == "GET":
            return render_template("password.html", csrf=session["csrf"], username=username,
                                   password_min_length=MIN_PASSWORD_LENGTH, password_max_length=MAX_PASSWORD_LENGTH)

        current_password = request.form.get("current_password", "")
        password = request.form.get("password", "")
        back = url_for("change_password")
        if not MIN_PASSWORD_LENGTH <= len(password) <= MAX_PASSWORD_LENGTH or password != request.form.get("confirm_password"):
            flash(f"Enter matching new passwords of {MIN_PASSWORD_LENGTH}–{MAX_PASSWORD_LENGTH} characters.", "error")
            return redirect(back, code=303)

        old_token = digest(session["token"])
        attempts_key = "password:" + username
        with g.db:
            g.db.execute("BEGIN IMMEDIATE")
            now = time()
            current = g.db.execute("SELECT u.password, s.expires " + ACTIVE_SESSION,
                                   (old_token, now, viewer_only)).fetchone()
            if not current:
                abort(403)
            g.db.execute("DELETE FROM login_failures WHERE client=? AND time<?", (attempts_key, now - LOGIN_WINDOW))
            attempts = g.db.execute("SELECT count(*) FROM login_failures WHERE client=?", (attempts_key,)).fetchone()[0]
            if attempts >= MAX_PASSWORD_ATTEMPTS:
                flash("Too many attempts. Try again in 15 minutes.", "error")
                return redirect(back, code=303)
            if len(current_password) > MAX_PASSWORD_LENGTH or not check_password_hash(current["password"], current_password):
                g.db.execute("INSERT INTO login_failures VALUES (?, ?)", (attempts_key, now))
                flash("Your current password is incorrect.", "error")
                return redirect(back, code=303)
            if password == current_password:
                flash("Choose a new password that differs from your current password.", "error")
                return redirect(back, code=303)
            token = secrets.token_urlsafe(32)
            g.db.execute("UPDATE users SET password=? WHERE username=?", (generate_password_hash(password), username))
            g.db.execute("DELETE FROM sessions WHERE username=?", (username,))
            g.db.execute("INSERT INTO sessions VALUES (?, ?, ?)", (digest(token), username, current["expires"]))
            g.db.execute("DELETE FROM login_failures WHERE client=?", (attempts_key,))
            audit(g.db, username, "password_changed")
        with share_lock:
            share_details.pop(old_token, None)
        session.clear()
        session.update(token=token, csrf=secrets.token_urlsafe(32))
        flash("Password changed. Other sessions have been signed out.", "success")
        return redirect(back, code=303)

    @app.get("/assets/veto-logo.png")
    def veto_logo():
        return send_file(ROOT.parent / "RevenueLive" / "static" / "veto-logo.png", mimetype="image/png")

    @app.get("/admin/viewers")
    @require_admin
    def viewers():
        accounts = g.db.execute("""
            SELECT u.username, d.username IS NOT NULL AS disabled
            FROM users u LEFT JOIN disabled_viewers d USING(username)
            WHERE u.role='viewer' ORDER BY disabled, u.username COLLATE NOCASE
        """).fetchall()
        with share_lock:
            details = share_details.pop(digest(session["token"]), None)
        if details and details["expires"] <= time():
            details = None
        sign_in_url = share_origin + url_for("login") if share_origin else url_for("login", _external=True)
        return render_template("viewers.html", csrf=session["csrf"], accounts=accounts,
                               user=g.user["username"], sign_in_url=sign_in_url,
                               shared_address=bool(share_origin), details=details,
                               password_min_length=MIN_PASSWORD_LENGTH, password_max_length=MAX_PASSWORD_LENGTH)

    @app.post("/admin/viewers")
    @require_admin
    def update_viewer():
        action = request.form.get("action")
        username = normalize_email(request.form.get("email", ""))
        if action not in {"create", "reset", "disable", "enable"}:
            abort(400)
        if action == "create" and not valid_email(username):
            flash("Enter a valid email address.", "error")
            return redirect(url_for("viewers"), code=303)
        if action == "create" and username == SUPER_ADMIN_EMAIL:
            flash("That email is reserved for the super admin.", "error")
            return redirect(url_for("viewers"), code=303)
        if action in {"create", "reset"}:
            password = request.form.get("password", "")
            if not MIN_PASSWORD_LENGTH <= len(password) <= MAX_PASSWORD_LENGTH or password != request.form.get("confirm_password"):
                flash(f"Enter matching passwords of {MIN_PASSWORD_LENGTH}–{MAX_PASSWORD_LENGTH} characters.", "error")
                return redirect(url_for("viewers"), code=303)
            password_hash = generate_password_hash(password)

        with g.db:
            # Keep permission checks, account updates and session revocation in one write transaction.
            g.db.execute("BEGIN IMMEDIATE")
            admin = g.db.execute("""
                SELECT 1 FROM sessions s JOIN users u USING(username)
                WHERE s.token=? AND s.expires>? AND u.role='admin'
            """, (digest(session["token"]), time())).fetchone()
            if not admin:
                abort(403)
            current = g.db.execute("SELECT role FROM users WHERE username=?", (username,)).fetchone()
            if action == "create":
                if current:
                    flash("That email is already in use.", "error")
                    return redirect(url_for("viewers"), code=303)
                g.db.execute("INSERT INTO users VALUES (?, ?, 'viewer')", (username, password_hash))
                message = "Viewer created."
            else:
                if not current or current["role"] != "viewer":
                    abort(404)
                if action == "reset":
                    g.db.execute("UPDATE users SET password=? WHERE username=?", (password_hash, username))
                    message = "Password updated and existing sessions signed out."
                elif action == "disable":
                    g.db.execute("INSERT OR IGNORE INTO disabled_viewers VALUES (?)", (username,))
                    message = "Viewer access disabled and existing sessions signed out."
                else:
                    g.db.execute("DELETE FROM disabled_viewers WHERE username=?", (username,))
                    message = "Viewer access enabled."
                if action != "enable":
                    g.db.execute("DELETE FROM sessions WHERE username=?", (username,))
            audit(g.db, g.user["username"], f"viewer_{action}: {username}")
        if action in {"create", "reset"}:
            token = digest(session["token"])
            receipt = secrets.token_hex(16)
            entry = {"username": username, "password": password,
                     "expires": time() + SHARE_DETAILS_TTL, "receipt": receipt}
            with share_lock:
                if len(share_details) >= 128:
                    share_details.pop(next(iter(share_details)))
                share_details[token] = entry
            timer = Timer(SHARE_DETAILS_TTL, expire_share_details, args=(token, receipt))
            timer.daemon = True
            timer.start()
        flash(message, "success")
        return redirect(url_for("viewers"), code=303)

    @app.get("/assets/chart.js")
    @require_login
    def chart_library():
        return send_file(ROOT.parent / "RevenueLive" / "static" / "chart.umd.min.js", mimetype="text/javascript")

    @app.get("/assets/flatpickr.<kind>")
    @require_login
    def calendar_library(kind):
        types = {"js": "text/javascript", "css": "text/css"}
        if kind not in types:
            abort(404)
        return send_file(ROOT.parent / "RevenueLive" / "static" / f"flatpickr.min.{kind}", mimetype=types[kind])

    @app.get("/api/dates")
    @require_login
    def dates():
        today = datetime.now(IST).date()
        available = [d.isoformat() for d in archive.dates() if d <= today]
        return jsonify(dates=available, today=today.isoformat())

    def selected_channels():
        selected = set(request.args.getlist("channel"))
        if len(selected) > 100 or any(len(key) > 100 for key in selected):
            abort(400, description="Invalid channel selection.")
        return selected

    def report_selection():
        now = datetime.now(IST)
        if "last_minutes" in request.args:
            minutes = request.args.get("last_minutes", type=int)
            if minutes is None or not 1 <= minutes <= 2880:
                abort(400, description="Choose a rolling range of up to 2,880 minutes.")
            end = now
            start = end - timedelta(minutes=minutes - 1)
            time_band = (start.hour * 60 + start.minute, end.hour * 60 + end.minute)
            return start.date(), end.date(), selected_channels(), now, time_band
        try:
            start, end = (date.fromisoformat(request.args[key]) for key in ("from", "to"))
        except (KeyError, ValueError):
            abort(400, description="Choose a valid start and end date.")
        if end < start or end > now.date() or start.year < 2000:
            abort(400, description="Choose a valid date range ending no later than today IST.")
        clocks = [request.args.get(key, default) for key, default in (("from_time", "00:00"), ("to_time", "23:59"))]
        if any(not REPORT_CLOCK.fullmatch(clock) for clock in clocks):
            abort(400, description="Enter valid IST times in HH:MM format.")
        time_band = tuple(int(clock[:2]) * 60 + int(clock[3:]) for clock in clocks)
        if start == end and time_band[1] < time_band[0]:
            abort(400, description="The end time must be at or after the start time.")
        if start == now.date() and time_band[0] > now.hour * 60 + now.minute:
            abort(400, description="The selected From time has not started in IST.")
        return start, end, selected_channels(), now, time_band

    def selection_payload(start, end, time_band):
        return {"from": start.isoformat(), "to": end.isoformat(),
                **{key: f"{minute // 60:02d}:{minute % 60:02d}"
                   for key, minute in zip(("fromTime", "toTime"), time_band)}}

    def get_report(*, all_videos=False, progress=None):
        nonlocal historical_snapshot
        start, end, selected, now, time_band = report_selection()
        if end == now.date():
            result = archive.report(start, end, selected, now, time_band=time_band, all_videos=all_videos, progress=progress)
            return result, start, end, now, time_band

        key = start, end, frozenset(selected), time_band
        with snapshot_lock:
            snapshot = historical_snapshot
            if snapshot and monotonic() >= snapshot[1]:
                historical_snapshot = snapshot = None
        if snapshot and snapshot[0] == key:
            result = snapshot[2].copy()
        else:
            # Overview and CSV can use the same historical counts and dates.
            result = archive.report(start, end, selected, now, time_band=time_band, all_videos=True, progress=progress)
            size = len(result["points"]) + sum(map(len, result["channel_minutes"].values()))
            if not result["read_errors"] and size <= HISTORICAL_SNAPSHOT_ENTRIES:
                with snapshot_lock:
                    historical_snapshot = key, monotonic() + HISTORICAL_SNAPSHOT_TTL, result.copy()
        if not all_videos:
            result["videos"] = result["videos"][:100]
        return result, start, end, now, time_band

    @app.get("/api/progress/<progress_id>")
    @require_login
    def report_progress(progress_id):
        if not PROGRESS_ID.fullmatch(progress_id):
            abort(404)
        key = digest(session["token"]), progress_id
        with progress_lock:
            progress = progress_by_request.get(key)
        if progress is None:
            return jsonify(progress=None)
        started, completed, total = progress
        return jsonify(progress={"completed": completed, "total": total, "elapsed": monotonic() - started})

    @app.get("/api/live-videos")
    @require_login
    def live_videos():
        selected = selected_channels()
        return jsonify(archive.live_videos(selected, datetime.now(IST)))

    @app.get("/api/insights/<tab>")
    @require_login
    @track_report_progress
    def insight(tab, *, progress=None):
        if tab not in TABS and tab != "share":
            abort(404)
        if not can_view_insight(tab):
            abort(403)
        start, end, selected, now, time_band = report_selection()
        params = {"mode": "video" if request.args.get("mode") == "video" else "channel"}
        result = insights.report(tab, start, end, selected, now, params, time_band=time_band, progress=progress)
        result["selection"] = selection_payload(start, end, time_band)
        return jsonify(result)

    @app.get("/api/insights/videos")
    @require_login
    @track_report_progress
    def video_timeline(*, progress=None):
        start, end, selected, now, time_band = report_selection()
        params = {key: request.args.get(key, "")[:160] for key in ("video", "video_channel")}
        if not all(params.values()):
            abort(400, description="Choose a video and a channel.")
        return jsonify(insights.report("videos", start, end, selected, now, params, time_band=time_band, progress=progress))

    @app.get("/api/report")
    @require_login
    @track_report_progress
    def report(*, progress=None):
        result, start, end, now, time_band = get_report(all_videos=request.args.get("catalog") == "all", progress=progress)
        points = result.pop("points")
        per_channel = result.pop("channel_minutes")
        day_count = (end - start).days + 1
        band = chart_band(day_count, len(points))
        observed = [point for point in points if point[1] is not None]
        latest = observed[-1] if observed else None
        peak = max(observed, key=lambda entry: entry[1], default=None)
        buckets = range(0, len(points), band)
        channel_series = {}
        summaries = {}
        for channel in result["channels"]:
            key = channel["key"]
            values = [per_channel[key].get(stamp) for stamp, _, _ in points]
            summaries[key] = channel_summaries(per_channel[key], start, day_count)
            channel_series[key] = values if band == 1 else [
                max((value for value in values[start:start + band] if value is not None), default=None)
                for start in buckets
            ]
        result.update(
            trend=bucket_series(points, band), channel_series=channel_series, band=band,
            summary_dates=[(start + timedelta(days=offset)).isoformat() for offset in range(day_count)],
            channel_summaries=summaries,
            average_total=sum(value for _, value, _ in observed) / len(observed) if observed else None,
            latest_total=latest[1] if latest else None, latest_minute=latest[0].isoformat(timespec="minutes") if latest else None,
            latest_channels=latest[2] if latest else 0, peak_total=peak[1] if peak else None,
            peak_channels=peak[2] if peak else 0,
            peak_minute=peak[0].isoformat(timespec="minutes") if peak else None,
            observed_minutes=len(observed), total_minutes=len(points),
            range_start=points[0][0].isoformat(timespec="minutes") if points else None,
            range_end=points[-1][0].isoformat(timespec="minutes") if points else None,
            now=now.replace(tzinfo=None).isoformat(timespec="seconds"),
            selection=selection_payload(start, end, time_band),
        )
        return jsonify(result)

    @app.get("/api/export")
    @require_login
    def export():
        result, start, end, _now, _time_band = get_report()
        # Channel names originate from files and must remain text in spreadsheet software.
        labels = [channel["name"] for channel in result["channels"]]
        columns = ["'" + label if label.lstrip().startswith(("=", "+", "-", "@")) else label for label in labels]
        series = [result["channel_minutes"][channel["key"]] for channel in result["channels"]]

        def rows():
            with io.StringIO(newline="") as buffer:
                buffer.write("\ufeff")
                writer = csv.writer(buffer)
                writer.writerow(["minute_ist", "reported_concurrency", "channels_with_counts", *columns])
                for stamp, count, coverage in result["points"]:
                    writer.writerow([stamp.isoformat(sep=" ", timespec="minutes"), count, coverage,
                                     *(values.get(stamp) for values in series)])
                    if buffer.tell() >= 65536:
                        yield buffer.getvalue()
                        buffer.seek(0)
                        buffer.truncate()
                yield buffer.getvalue()

        return Response(
            rows(), mimetype="text/csv",
            headers={"Content-Disposition": f'attachment; filename="youtube_concurrency_{start}_to_{end}_IST.csv"'},
        )

    @app.get("/api/audit")
    @require_admin
    def audit_log():
        return jsonify(events=[dict(row) for row in g.db.execute(
            "SELECT time, user, event FROM audit ORDER BY id DESC LIMIT 100"
        )])

    return app


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("action", choices=["serve", "user", "bootstrap"], nargs="?", default="serve")
    parser.add_argument("--port", type=int, default=8822)
    parser.add_argument("--archive", default=os.getenv("YT_DASH_ARCHIVE", ARCHIVE))
    parser.add_argument("--instance", type=Path, default=ROOT / "instance")
    parser.add_argument("--https-cookie", action="store_true")
    parser.add_argument("--viewer-only", action="store_true", help="Accept viewer accounts through the HTTPS proxy.")
    parser.add_argument("--email", "--username", dest="email", default=SUPER_ADMIN_EMAIL)
    parser.add_argument("--role", choices=["admin", "viewer"])
    args = parser.parse_args()
    if args.action == "serve":
        if args.viewer_only and not args.https_cookie:
            parser.error("--viewer-only requires --https-cookie and an HTTPS reverse proxy.")
        app = create_app(args.instance, args.archive, args.https_cookie, viewer_only=args.viewer_only)
        try:
            from waitress import serve
        except ImportError:
            if args.https_cookie:
                parser.error("Install waitress before deploying behind an HTTPS reverse proxy.")
            app.run(host="127.0.0.1", port=args.port, debug=False)
        else:
            proxy = {"trusted_proxy": "127.0.0.1",
                     "trusted_proxy_headers": {"x-forwarded-for", "x-forwarded-proto"}} if args.https_cookie else {}
            serve(app, host="127.0.0.1", port=args.port, threads=4, channel_timeout=240, **proxy)
        return
    database, _key = initialize(args.instance)
    if args.action == "bootstrap":
        with closing(connect(database)) as db, db:
            if db.execute("SELECT 1 FROM users LIMIT 1").fetchone():
                return
            password = secrets.token_urlsafe(24)
            db.execute("INSERT INTO users VALUES (?, ?, 'admin')", (SUPER_ADMIN_EMAIL, generate_password_hash(password)))
            with (args.instance / "local-login.txt").open("x", encoding="utf-8") as handle:
                handle.write(f"Email: {SUPER_ADMIN_EMAIL}\nPassword: {password}\n")
            audit(db, SUPER_ADMIN_EMAIL, "bootstrap")
        print(f"Created local login file in {args.instance}")
        return
    username = normalize_email(args.email)
    if not valid_email(username):
        parser.error("Enter a valid email address.")
    is_super_admin = username == SUPER_ADMIN_EMAIL
    if is_super_admin and args.role == "viewer":
        parser.error("The default super admin must have the admin role.")
    role = args.role or ("admin" if is_super_admin else "viewer")
    password = getpass("Password: ")
    if not MIN_PASSWORD_LENGTH <= len(password) <= MAX_PASSWORD_LENGTH or password != getpass("Confirm password: "):
        parser.error(f"Use matching passwords of {MIN_PASSWORD_LENGTH}–{MAX_PASSWORD_LENGTH} characters.")
    with closing(connect(database)) as db, db:
        db.execute("""
            INSERT INTO users VALUES (?, ?, ?)
            ON CONFLICT(username) DO UPDATE SET password=excluded.password, role=excluded.role
        """, (username, generate_password_hash(password), role))
        db.execute("DELETE FROM disabled_viewers WHERE username=? AND ?='admin'", (username, role))
        db.execute("DELETE FROM sessions WHERE username=?", (username,))
        audit(db, username, "account_updated_locally")


if __name__ == "__main__":
    main()
