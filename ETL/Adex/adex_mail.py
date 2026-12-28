"""Optional Adex invitations and password recovery for local identities."""
from contextlib import closing
from email.message import EmailMessage
import os
import secrets
import smtplib
import ssl
from time import time
from urllib.parse import urlsplit

from flask import abort, g, redirect, request, session, url_for


def configured_sender():
    if os.getenv("ADEX_ENABLE_MAIL") != "1":
        return None
    origin = os.getenv("APP_URL", "").rstrip("/")
    parsed = urlsplit(origin)
    sender, host = os.getenv("SMTP_FROM"), os.getenv("SMTP_HOST")
    if (parsed.scheme != "https" or not parsed.hostname or parsed.username or parsed.password
            or parsed.path or parsed.query or parsed.fragment or not sender or not host):
        raise RuntimeError("Adex mail requires an HTTPS APP_URL origin, SMTP_HOST and SMTP_FROM.")

    def send(email, code):
        mail = EmailMessage()
        mail["To"], mail["From"] = email, sender
        mail["Subject"] = "India TV Adex · Set your password"
        mail.set_content(f"Open {origin}/Adex/login and enter {email}. Select the recovery option "
                         f"and use this single-use code as the password. It expires in 30 minutes.\n\n{code}\n\n"
                         "If you did not request access, ignore this message. Do not share this code.")
        with smtplib.SMTP(host, int(os.getenv("SMTP_PORT", "587")), timeout=10) as server:
            server.starttls(context=ssl.create_default_context())
            if os.getenv("SMTP_USERNAME"):
                server.login(os.environ["SMTP_USERNAME"], os.environ.get("SMTP_PASSWORD", ""))
            server.send_message(mail)
    return send


def install(app, control, sender):
    with closing(control.connect()) as db, db:
        db.executescript("""
            CREATE TABLE IF NOT EXISTS mail_codes(
              username TEXT PRIMARY KEY REFERENCES users(username), digest TEXT NOT NULL, expires REAL NOT NULL);
            CREATE TABLE IF NOT EXISTS mail_limits(identity TEXT PRIMARY KEY, expires REAL NOT NULL);
            CREATE TRIGGER IF NOT EXISTS expire_on_password AFTER UPDATE OF password ON users
              BEGIN DELETE FROM mail_codes WHERE username=NEW.username; END;
            CREATE TRIGGER IF NOT EXISTS expire_on_disable AFTER INSERT ON disabled_viewers
              BEGIN DELETE FROM mail_codes WHERE username=NEW.username; END;
        """)
    app.config["ADEX_MAIL"] = bool(sender)
    control.sender = sender

    @app.post("/account/request")
    def request_code():
        if not sender or g.user:
            abort(403)
        email = control.auth.normalize_email(request.form.get("email",""))
        if control.auth.valid_email(email):
            issue(control,email,"anonymous")
        session["mail_notice"] = "If this account is eligible, use the emailed recovery code within 30 minutes."
        return redirect(url_for("login"),code=303)


def issue(control,email,actor):
    db = g.db
    code = secrets.token_urlsafe(24)
    digest = control.auth.digest(code)
    with db:
        db.execute("BEGIN IMMEDIATE")
        now = time()
        db.execute("DELETE FROM mail_limits WHERE expires<=?",(now,))
        db.execute("DELETE FROM mail_codes WHERE expires<=?",(now,))
        keys = ["email:"+email]
        if actor=="anonymous":
            keys.append("client:"+(request.remote_addr or "local"))
        for key in keys:
            if db.execute("SELECT 1 FROM mail_limits WHERE identity=?",(key,)).fetchone():
                return False
        db.executemany("INSERT INTO mail_limits VALUES(?,?)",[(key,now+60) for key in keys])
        allowed = db.execute("""SELECT 1 FROM account_settings WHERE username=? AND revenue_id IS NULL
                           AND username NOT IN (SELECT username FROM disabled_viewers)""",(email,)).fetchone()
        if not allowed:
            return False
        db.execute("INSERT OR REPLACE INTO mail_codes VALUES(?,?,?)",(email,digest,now+1800))
    try:
        control.sender(email,code)
    except (OSError,ValueError,smtplib.SMTPException):
        with db:
            db.execute("DELETE FROM mail_codes WHERE digest=?",(digest,))
            control.journal.write(db,actor,"account_email",email,"failed","Mail delivery failed")
        return False
    control.journal.event(actor,"account_email",email)
    return True
