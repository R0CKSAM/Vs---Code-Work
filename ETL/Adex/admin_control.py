"""Permissions and identity for the isolated /Adex workspace."""
from contextlib import closing
from functools import partial
import hmac
import json
from math import ceil
import secrets
from time import time

import duckdb
from flask import abort, current_app, g, redirect, render_template, request, session, url_for
from werkzeug.security import check_password_hash, generate_password_hash

from audit_trail import Journal
from adex_mail import issue
from report_catalog import Catalog
from preview_8850.sections import GROUPS, TESTING_REPORTS, resolve, viewer_sections

ROLES = ("viewer", "admin")
CREDENTIAL_MIN = 8
SCHEMA = """
CREATE TABLE IF NOT EXISTS account_settings(
 username TEXT PRIMARY KEY REFERENCES users(username), company TEXT NOT NULL DEFAULT '',
 must_change INTEGER NOT NULL DEFAULT 0,
 channels TEXT, recovery_hash TEXT, revenue_id INTEGER UNIQUE);
CREATE TABLE IF NOT EXISTS owner(singleton INTEGER PRIMARY KEY CHECK(singleton=1),
 username TEXT UNIQUE NOT NULL REFERENCES users(username));
CREATE INDEX IF NOT EXISTS user_sessions ON sessions(username);
CREATE TABLE IF NOT EXISTS session_links(
 token TEXT PRIMARY KEY REFERENCES sessions(token) ON DELETE CASCADE, version TEXT NOT NULL);
"""
# Keep credentials out of the profiles passed to templates. Sign-in needs no session counts or grants.
LOGIN_ACCOUNT = """
SELECT u.role, a.revenue_id, a.must_change, u.password, a.recovery_hash,
       o.username IS NOT NULL AS owner
FROM users u LEFT JOIN account_settings a USING(username)
LEFT JOIN owner o USING(username)
WHERE u.username=? AND NOT EXISTS (SELECT 1 FROM disabled_viewers d WHERE d.username=u.username)
"""
ACCOUNTS = """
SELECT u.username, u.role, a.company,a.channels,a.must_change,a.revenue_id,v.sections,
 d.username IS NOT NULL AS disabled, o.username IS NOT NULL AS owner,
 (SELECT count(*) FROM sessions s WHERE s.username=u.username AND expires>?) AS sessions
FROM users u LEFT JOIN account_settings a USING(username)
LEFT JOIN disabled_viewers d USING(username) LEFT JOIN adex_viewer_access v USING(username)
LEFT JOIN owner o USING(username)
"""


def feedback(message, tab="access"):
    session["admin_feedback"] = message
    return redirect(url_for("admin", tab=tab), code=303)


def valid_password(value):
    return CREDENTIAL_MIN <= len(value) <= 256 and bool(value.strip())


class Control:
    def __init__(self, db_path, secret, auth, sections, uploads, revenue_connect):
        self.auth, self.sections, self.uploads = auth, sections, uploads
        self.connect = partial(auth.connect, db_path)
        self.revenue_connect = revenue_connect
        self.journal = Journal(self.connect, secret)
        self.dummy = generate_password_hash(secrets.token_urlsafe(24))
        self.channel_cache = None
        with closing(self.connect()) as db, db:
            db.executescript(SCHEMA)
            db.execute("""INSERT OR IGNORE INTO owner SELECT 1,username FROM users WHERE role='admin'
                          ORDER BY username=? DESC, rowid LIMIT 1""", (auth.SUPER_ADMIN_EMAIL,))
            db.execute("INSERT OR IGNORE INTO account_settings(username) SELECT username FROM users")
        self.uploads.on_event = self.journal.event
        self.catalog = Catalog(self)

    def channels(self):
        path = self.uploads.snapshot
        if not path.is_file():
            return ()
        version = path.stat().st_mtime_ns
        if self.channel_cache and self.channel_cache[0] == version:
            return self.channel_cache[1]
        with duckdb.connect(config={"threads": 2}) as db:
            names = tuple(r[0] for r in db.execute("""SELECT DISTINCT trim(channel)
              FROM read_parquet(?) WHERE nullif(trim(channel),'') IS NOT NULL ORDER BY 1""",
              [str(path)]).fetchall())
        self.channel_cache = (version, names)
        return names

    def revenue(self, email, role, uid=None):
        # An injected RevenueLive Database.connect is read-only here. Never replicate password hashes.
        if self.revenue_connect is None:
            return None
        try:
            with closing(self.revenue_connect()) as remote:
                if uid is not None:
                    rows = remote.execute("""SELECT id,password,role FROM users
                           WHERE id=? AND active=1 AND must_change=0""",(uid,)).fetchall()
                else:
                    rows = remote.execute("""SELECT u.id,u.password,u.role FROM users u
                        JOIN email_accounts e ON e.user_id=u.id WHERE lower(e.email)=?
                        AND e.verified=1 AND u.active=1 AND u.must_change=0""", (email,)).fetchall()
        except Exception:
            current_app.logger.error("RevenueLive identity service unavailable")
            abort(503, "Account service unavailable.")
        if len(rows) != 1 or rows[0]["role"] != role or (uid is not None and rows[0]["id"] != uid):
            return None
        return rows[0]

    def directory(self):
        if not self.revenue_connect or not g.owner or not request.args.get("new"):
            return []
        try:
            linked = {r[0] for r in g.db.execute("SELECT revenue_id FROM account_settings WHERE revenue_id IS NOT NULL")}
            with closing(self.revenue_connect()) as source:
                return [dict(r) for r in source.execute("""SELECT u.id,u.username,u.role,u.must_change,
                        p.company_name FROM users u LEFT JOIN user_profiles p ON p.user_id=u.id
                        WHERE u.active=1 ORDER BY u.username""").fetchall()
                        if r["id"] not in linked and r["role"] in ROLES]
        except Exception:
            current_app.logger.error("RevenueLive directory unavailable")
            return None

    def context(self, app):
        if not g.user:
            return
        email = g.user["username"]
        profile = g.db.execute(ACCOUNTS+" WHERE u.username=?", (time(), email)).fetchone()
        if not profile or profile["disabled"] or (profile["role"]=="admin") != (g.user["role"]=="admin"):
            abort(403)
        g.profile = profile
        g.owner = bool(profile["owner"])
        if profile["revenue_id"] is not None:
            linked = self.revenue(email, profile["role"], profile["revenue_id"])
            token = self.auth.digest(session["token"])
            version = g.db.execute("SELECT version FROM session_links WHERE token=?", (token,)).fetchone()
            if not linked or not version or not hmac.compare_digest(version[0], self.auth.digest(linked["password"])):
                with g.db:
                    g.db.execute("DELETE FROM sessions WHERE token=?", (token,))
                    self.journal.write(g.db, email, "shared_session_revoked")
                session.clear()
                if request.method in {"GET", "HEAD"} and request.endpoint in {"overview", "admin", "account"}:
                    return redirect(url_for("login"), code=303)
                abort(401)
        g.grants = frozenset(self.sections) if g.owner else viewer_sections(profile)
        if not g.owner and profile["channels"] is not None:
            g.channel_scope = tuple(json.loads(profile["channels"]))
        try:
            visible = json.loads(app.config["PREVIEW_SECTIONS"].read_text("utf-8-sig"))
            if not isinstance(visible, list) or not all(isinstance(s,str) for s in visible):
                raise ValueError()
        except (OSError, ValueError):
            visible = []
            current_app.logger.error("Invalid section configuration")
        g.sections = g.grants.intersection(resolve(visible))
        # Testing changes the layout only. It never grants a report by itself.
        if "testing" in g.sections and g.sections.isdisjoint(TESTING_REPORTS):
            g.sections = g.sections - {"testing"}
        # Opaque per-login marker for pages open during sign-out or a change of account.
        g.view_id = self.auth.digest(json.dumps([session["csrf"], sorted(g.sections)]))
        if profile["must_change"] and request.endpoint not in {"account", "logout"}:
            if request.method == "GET" and not request.path.startswith("/api/"):
                return redirect(url_for("account"), code=303)
            abort(403, "Change your temporary password first.")
        if request.path.startswith("/api/") and not g.sections:
            abort(403)
        if request.path.startswith("/api/"):
            self.catalog.scope()

    @staticmethod
    def login_page(error="", status=200, email="", *, credentials=False, mail_notice=""):
        return render_template("login.html", error=error, email=email, credentials=credentials,
                               mail_notice=mail_notice,
                               csrf=session.setdefault("csrf", secrets.token_urlsafe(32))), status

    def _login_wait(self, client):
        """Time until the oldest of the last allowed attempts leaves the window."""
        now = time()
        row = g.db.execute(
            "SELECT time FROM login_failures WHERE client=? AND time>? "
            "ORDER BY time DESC LIMIT 1 OFFSET ?",
            (client, now - self.auth.LOGIN_WINDOW, self.auth.MAX_PASSWORD_ATTEMPTS - 1),
        ).fetchone()
        return max(1, ceil(row[0] + self.auth.LOGIN_WINDOW - now)) if row else 0

    def login(self):
        auth = self.auth
        if g.user:
            return redirect(url_for("overview"), code=303)
        if request.method == "HEAD":
            # Availability checks must never count as attempts or consume login feedback.
            return "", 200
        if request.method == "GET":
            error, status, email = session.pop("login_feedback", ("",200,""))
            return self.login_page(error, status, email, credentials=status == 401,
                                   mail_notice=session.pop("mail_notice", ""))
        email = auth.normalize_email(request.form.get("email", ""))
        password = request.form.get("password","")
        client = request.remote_addr or "local"
        recovery = request.form.get("recovery") == "1"
        if recovery and not self.sender:
            abort(400)
        if not auth.valid_email(email):
            return self.login_page("Enter a valid email address.", 400)
        if not password or len(password) > auth.MAX_PASSWORD_LENGTH:
            return self.login_page("Check your email and password.", 400, email, credentials=True)

        def throttled(seconds):
            minutes = ceil(seconds / 60)
            wait = "a minute" if minutes == 1 else f"{minutes} minutes"
            page, status = self.login_page(f"Too many sign-in attempts. Try again in {wait}.", 429, email)
            return page, status, {"Retry-After": str(seconds)}

        db = g.db
        if wait := self._login_wait(client):
            self.journal.event("anonymous", "login_throttled", email, "denied")
            return throttled(wait)
        row = db.execute(LOGIN_ACCOUNT, (email,)).fetchone()
        shared = bool(row and row["revenue_id"] is not None)
        if shared:
            remote = self.revenue(email, row["role"], row["revenue_id"]) if not recovery else None
            expected = remote["password"] if remote else None
        else:
            expected = row["recovery_hash" if recovery else "password"] if row else None
        matched = check_password_hash(expected or self.dummy, password)
        with db:
            db.execute("BEGIN IMMEDIATE")
            if wait := self._login_wait(client):
                self.journal.write(db,"anonymous","login_throttled",email,"denied")
                return throttled(wait)
            db.execute("DELETE FROM login_failures WHERE time<=?", (time()-auth.LOGIN_WINDOW,))
            emailed = (recovery and not shared and password.isascii()
                       and db.execute("SELECT 1 FROM mail_codes WHERE username=? AND digest=? AND expires>?",
                                      (email,auth.digest(password),time())).fetchone())
            # Recheck under the write lock in case access changed during password verification.
            if (row and ((expected and matched) or emailed)
                    and db.execute(LOGIN_ACCOUNT, (email,)).fetchone() == row):
                if recovery:
                    db.execute("UPDATE account_settings SET recovery_hash=NULL,must_change=1 WHERE username=?", (email,))
                    db.execute("DELETE FROM sessions WHERE username=?", (email,))
                    db.execute("UPDATE users SET password=? WHERE username=?", (self.dummy,email))
                db.execute("DELETE FROM sessions WHERE expires<=?", (time(),))
                db.execute("DELETE FROM login_failures WHERE client=?", (client,))
                token = secrets.token_urlsafe(32)
                db.execute("INSERT INTO sessions VALUES(?,?,?)", (auth.digest(token),email,time()+auth.SESSION_SECONDS))
                if shared:
                    db.execute("INSERT INTO session_links VALUES(?,?)", (auth.digest(token),auth.digest(expected)))
                self.journal.write(db,email,"recovery_used" if recovery else "sign_in")
                session.clear()
                session.update(token=token, csrf=secrets.token_urlsafe(32))
                if recovery:
                    session["recovering"] = True
                destination = "account" if recovery or row["must_change"] else (
                    "admin" if row["owner"] else "overview")
                return redirect(url_for(destination),code=303)
            db.execute("INSERT INTO login_failures VALUES(?,?)",(client,time()))
            self.journal.write(db,"anonymous","recovery_failed" if recovery else "sign_in",email,"denied")
        message = "Check your email and recovery code." if recovery else "Check your email and password."
        session["login_feedback"] = (message, 401, email)
        return redirect(url_for("login"),code=303)

    def account(self):
        if not g.user:
            if request.method in {"GET", "HEAD"}:
                return redirect(url_for("login"), code=303)
            abort(401)
        if request.method == "HEAD":
            return "", 200
        email, db = g.user["username"], g.db
        if request.method == "GET":
            return render_template("account.html",csrf=session["csrf"],message=session.pop("account_notice",""))
        if g.profile["revenue_id"] is not None:
            abort(403)
        op = request.form.get("operation")
        current = request.form.get("current","")
        new = request.form.get("password","")
        if op not in ("password","recovery") or (op=="recovery" and (not self.sender or g.profile["must_change"])):
            abort(400)
        with db:
            db.execute("BEGIN IMMEDIATE")
            token = self.auth.digest(session["token"])
            if not db.execute("SELECT 1 FROM sessions WHERE token=? AND username=? AND expires>?",
                              (token,email,time())).fetchone():
                abort(401)
            stored = db.execute("SELECT password FROM users WHERE username=?", (email,)).fetchone()[0]
            if not session.get("recovering") and not check_password_hash(stored,current):
                message = "Current password is incorrect."
                recent = db.execute("""SELECT count(*) FROM activity WHERE actor=? AND outcome='rejected'
                        AND action IN ('password','recovery') AND created>=?""",
                        (email,time()-self.auth.LOGIN_WINDOW)).fetchone()[0]
                if recent+1 >= self.auth.MAX_PASSWORD_ATTEMPTS:
                    db.execute("DELETE FROM sessions WHERE token=?", (token,))
                    self.journal.write(db,email,"account_locked",email,"denied","Session revoked")
                    session.clear()
                    return redirect(url_for("login"),code=303)
            elif op=="recovery":
                code = secrets.token_urlsafe(28)
                db.execute("UPDATE account_settings SET recovery_hash=? WHERE username=?",
                           (generate_password_hash(code),email))
                self.journal.write(db,email,"recovery_created")
                return render_template("account.html",csrf=session["csrf"],code=code)
            elif not valid_password(new) or new != request.form.get("confirm") or check_password_hash(stored,new):
                message = f"Use a different password of {CREDENTIAL_MIN}–256 characters and confirm it."
            else:
                db.execute("UPDATE users SET password=? WHERE username=?", (generate_password_hash(new),email))
                db.execute("UPDATE account_settings SET must_change=0,recovery_hash=NULL WHERE username=?", (email,))
                db.execute("DELETE FROM sessions WHERE username=?", (email,))
                self.journal.write(db,email,"password_changed")
                session.clear()
                return redirect(url_for("login"),code=303)
            self.journal.write(db,email,op,email,"rejected",message)
        session["account_notice"]=message
        return redirect(url_for("account"),code=303)

    def log_rates(self, db, actor, filename, rates):
        db.execute("BEGIN IMMEDIATE")
        changes = []
        for month, channel, group, rate, reference in rates:
            before = db.execute("""SELECT rate_paise,source_reference FROM government_fct_rates
                       WHERE month=? AND channel=? AND government_scope=?""",(month,channel,group)).fetchone()
            if not before or tuple(before)!=(rate,reference):
                changes.append(dict(month=month,channel=channel,group=group,
                                    prior_paise=before[0] if before else None,rate_paise=rate,
                                    prior_reference=before[1] if before else None,reference=reference))
        self.journal.write(db,actor,"rate_upload",filename,
                           detail=json.dumps(dict(rows=len(rates),changes=changes),ensure_ascii=False))

    @staticmethod
    def can_manage(row):
        if row["owner"] or row["username"] == g.user["username"]:
            return False
        if g.owner:
            return True
        if g.profile["role"] != "admin" or row["role"] != "viewer" or row["revenue_id"] is not None:
            return False
        if not viewer_sections(row) <= g.grants:
            return False
        scope = g.get("channel_scope")
        return scope is None or (row["channels"] is not None and
                                 set(json.loads(row["channels"])).issubset(scope))

    def access_version(self, row):
        # A new sign-in alone must not invalidate an edit in progress.
        return self.auth.digest(json.dumps({k: row[k] for k in row.keys() if k != "sessions"}, sort_keys=True))

    def manage(self):
        db, actor = g.db,g.user["username"]
        if request.method == "GET":
            query = request.args.get("q","").strip()[:100]
            accounts = db.execute(ACCOUNTS+""" WHERE instr(lower(u.username||' '||coalesce(a.company,'')),lower(?))
                                      ORDER BY owner DESC, u.username""",(time(),query)).fetchall()
            version = None
            if request.args.get("edit"):
                target = next((a for a in accounts if a["username"] == request.args["edit"]), None)
                if not target:
                    abort(404)
                if not self.can_manage(target):
                    abort(403)
                version = self.access_version(target)
            if not g.owner:
                accounts = [a for a in accounts if self.can_manage(a)]
            groups = {name: {key: label for key, label in items.items() if key in g.grants}
                      for name, items in GROUPS.items()}
            scope = g.get("channel_scope")
            channels = ()
            if request.args.get("edit") or request.args.get("new"):
                channels = [c for c in self.channels() if scope is None or c in scope]
            return render_template("people.html",tab="access",csrf=session["csrf"],accounts=accounts,
                                   query=query,section_groups=groups,viewer_sections=viewer_sections,access_version=version,
                                   testing_reports=TESTING_REPORTS,
                                   roles=ROLES if g.owner else ("viewer",),
                                   channels=channels,limited=scope is not None,
                                   shared=bool(self.revenue_connect and g.owner),directory=self.directory(),decode=json.loads,
                                   message=session.pop("admin_feedback",""))
        form = request.form
        email = self.auth.normalize_email(form.get("email",""))
        op = form.get("operation","")
        if op not in {"add","edit","reset","enable","disable","revoke","invite"} or not self.auth.valid_email(email):
            abort(400)
        invite = op=="invite" or (op=="add" and form.get("invite")=="1")
        if invite and (not self.sender or form.get("shared")=="1"):
            abort(400)
        with db:
            db.execute("BEGIN IMMEDIATE")
            if not db.execute("SELECT 1 FROM sessions WHERE token=? AND username=? AND expires>?",
                              (self.auth.digest(session["token"]),actor,time())).fetchone():
                abort(401)
            row = db.execute(ACCOUNTS+" WHERE u.username=?", (time(),email)).fetchone()
            if op != "add" and ("edit" in request.args or "access_version" in form):
                if not row or not self.can_manage(row):
                    abort(403)
                if form.get("access_version") != self.access_version(row):
                    self.journal.write(db,actor,op,email,"rejected","Outdated account form")
                    return feedback("Access changed while this page was open. Reopen the account to review its current settings.")
            if op=="invite":
                if not row or not self.can_manage(row) or row["revenue_id"] is not None:
                    abort(403)
                db.commit()
                delivered = issue(self,email,actor)
                return feedback("Setup email sent." if delivered else "Check account status and mail delivery, then wait a minute before retrying.")
            try:
                detail = self.update_account(db, row, email, op, form)
            except ValueError as error:
                db.rollback()
                self.journal.write(db,actor,op,email,"rejected",str(error))
                return feedback(str(error))
            db.execute("DELETE FROM sessions WHERE username=?", (email,))
            db.execute("DELETE FROM mail_codes WHERE username=?", (email,))
            self.journal.write(db,actor,op,email,"success",detail)
        if invite:
            delivered = issue(self,email,actor)
            return feedback("Account created and invitation sent." if delivered else
                            "Account created. Email delivery failed or was rate limited. Retry in Edit access.")
        message = {"disable":"Account disabled","enable":"Account enabled","add":"Account created",
                   "edit":"Access updated","reset":"Password reset","revoke":"Sessions ended"}[op]
        return feedback(f"{message} for {email}.")

    def update_account(self, db, row, email, op, form):
        if (op=="add") != (row is None):
            raise ValueError("Check the account email. The requested action was not applied.")
        role = row["role"] if row else "viewer"
        if op in {"add","edit"}:
            role = form.get("role", role)
        if role not in ROLES or (not g.owner and role != "viewer") or (row and not self.can_manage(row)):
            raise ValueError("You cannot manage this account or assign this role.")
        if op in {"enable","disable"}:
            if bool(row["disabled"]) == (op=="disable"):
                raise ValueError("The account is already in that state.")
            if op=="disable":
                db.execute("INSERT INTO disabled_viewers VALUES(?)", (email,))
            else:
                db.execute("DELETE FROM disabled_viewers WHERE username=?", (email,))
            return "Sessions revoked"
        if op=="revoke":
            return f"Sessions revoked: {row['sessions']}"
        shared = bool(row["revenue_id"] is not None) if row else form.get("shared")=="1"
        if shared and not g.owner:
            raise ValueError("Only the owner can link or change RevenueLive access.")
        if shared and op=="reset":
            raise ValueError("Manage this password in RevenueLive.")
        if op in {"add","reset"} and not shared:
            password = secrets.token_urlsafe(32) if op=="add" and form.get("invite")=="1" else form.get("password","")
            if not valid_password(password):
                raise ValueError(f"Use a temporary password of {CREDENTIAL_MIN}–256 characters.")
            hashed = generate_password_hash(password)
            if op=="reset":
                db.execute("UPDATE users SET password=? WHERE username=?",(hashed,email))
                db.execute("UPDATE account_settings SET must_change=1,recovery_hash=NULL WHERE username=?",(email,))
                return "Temporary password issued. Sessions revoked."
        if shared:
            uid = row["revenue_id"] if row else None
            if not row and form.get("revenue_id"):
                raw = form["revenue_id"]
                if not raw.isascii() or not raw.isdigit() or len(raw)>18:
                    raise ValueError("Choose an account from RevenueLive.")
                uid = int(raw)
            linked = self.revenue(email,role,uid)
            if not linked:
                raise ValueError("Choose an active RevenueLive account with the same role and no pending password change.")
            if db.execute("SELECT 1 FROM account_settings WHERE revenue_id=? AND username<>?",
                          (linked["id"],email)).fetchone():
                raise ValueError("This account is already linked.")
        sections = sorted(set(form.getlist("section")))
        if not sections or not set(sections) <= g.grants:
            raise ValueError("Choose at least one dashboard section within your own access.")
        if "testing" in sections and set(sections).isdisjoint(TESTING_REPORTS):
            raise ValueError("For Testing, select at least one agency, Zone, Advertiser or Brand report.")
        # A partial edit must never expand a restricted account to every channel.
        keep_channels = op == "edit" and "scope" not in form and row["channels"] is not None
        scope = form.get("scope", "selected" if keep_channels else "all")
        if scope not in {"all", "selected"} or (scope=="all" and g.get("channel_scope") is not None):
            raise ValueError("Select channels within your own access.")
        restricted = scope=="selected"
        channels = None
        if restricted:
            channels = json.loads(row["channels"]) if keep_channels else sorted(set(form.getlist("channel")))
        if restricted and g.get("channel_scope") is not None and not set(channels).issubset(g.channel_scope):
            raise ValueError("Select channels within your own access.")
        if restricted and (not channels or not set(channels)<=set(self.channels())):
            raise ValueError("Choose at least one valid published channel.")
        company = form.get("company","").strip()[:100]
        if op=="add":
            db.execute("INSERT INTO users VALUES(?,?,?)",(email,self.dummy if shared else hashed,role))
            db.execute("INSERT INTO account_settings(username,must_change,revenue_id) VALUES(?,?,?)",
                       (email,int(not shared),linked["id"] if shared else None))
        else:
            db.execute("UPDATE users SET role=? WHERE username=?",(role,email))
        db.execute("UPDATE account_settings SET company=?,channels=? WHERE username=?",
                   (company,json.dumps(channels) if restricted else None,email))
        db.execute("""INSERT INTO adex_viewer_access VALUES(?,?) ON CONFLICT(username)
                      DO UPDATE SET sections=excluded.sections""",(email," ".join(sections)))
        return json.dumps({"before":dict(row) if row else None,"role":role,"sections":sections,
                           "channels":channels,"company":company,"shared":shared,
                           "revenue_id":linked["id"] if shared else None},ensure_ascii=False)
