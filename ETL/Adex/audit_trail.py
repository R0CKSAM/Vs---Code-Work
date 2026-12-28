"""Local Adex activity journal. Keep older events verbatim with an explicit legacy status."""
import csv
import hashlib
import hmac
import io
import json
import logging
from contextlib import closing
from datetime import datetime, timedelta, timezone
from logging.handlers import RotatingFileHandler
from time import time

from flask import Response, abort, render_template, request, session, stream_with_context

IST = timezone(timedelta(hours=5, minutes=30))


def stamp(timestamp):
    return datetime.fromtimestamp(timestamp, IST).strftime("%d %b %Y, %H:%M:%S")


def csv_cell(value):
    text = str(value)
    return "'" + text if text.lstrip().startswith(("=", "+", "-", "@")) or text.startswith(("\r", "\n", "\t")) else text


class RequestLog(RotatingFileHandler):
    """Release the Windows file lock between requests, including test app disposal."""
    def emit(self, record):
        try:
            super().emit(record)
        finally:
            if self.stream:
                self.stream.close()
                self.stream = None


class Journal:
    def __init__(self, folder, connect, secret):
        self.connect = connect
        self.key = hmac.digest(secret.encode(), b"adex/activity/v1", "sha256")
        self.log = logging.Logger("adex.admin")
        handler = RequestLog(folder / "admin.log", maxBytes=5*1024**2, backupCount=5,
                                      encoding="utf-8", delay=True)
        handler.setFormatter(logging.Formatter("%(asctime)s %(levelname)s %(message)s"))
        self.log.addHandler(handler)
        with closing(connect()) as db, db:
            db.executescript("""
                CREATE TABLE IF NOT EXISTS activity(
                  id INTEGER PRIMARY KEY, created REAL NOT NULL, actor TEXT NOT NULL,
                  action TEXT NOT NULL, target TEXT NOT NULL, outcome TEXT NOT NULL,
                  detail TEXT NOT NULL, signature TEXT NOT NULL);
                CREATE INDEX IF NOT EXISTS action_time ON activity(action,created);
                CREATE INDEX IF NOT EXISTS activity_time ON activity(created);
                CREATE TABLE IF NOT EXISTS journal_head(id INTEGER PRIMARY KEY CHECK(id=1), signature TEXT);
                CREATE TRIGGER IF NOT EXISTS preserve_events BEFORE UPDATE ON activity
                  BEGIN SELECT RAISE(ABORT,'Immutable activity'); END;
                CREATE TRIGGER IF NOT EXISTS preserve_history BEFORE DELETE ON activity
                  BEGIN SELECT RAISE(ABORT,'Immutable activity'); END;
            """)
            db.execute("BEGIN IMMEDIATE")
            if not db.execute("SELECT 1 FROM journal_head").fetchone():
                if db.execute("SELECT 1 FROM activity").fetchone():
                    raise RuntimeError("Activity journal head missing")
                db.execute("INSERT INTO journal_head VALUES(1,'')")
                for row in db.execute("SELECT * FROM audit ORDER BY id"):
                    self.write(db, row["user"] or "system", "legacy", "", "legacy",
                               row["event"], row["time"])

    def sign(self, previous, fields):
        message = json.dumps([previous, *fields], separators=(",", ":")).encode()
        return hmac.new(self.key, message, hashlib.sha256).hexdigest()

    def write(self, db, actor, action, target="", outcome="success", detail="", created=None):
        if not db.in_transaction:
            db.execute("BEGIN IMMEDIATE")
        head = db.execute("SELECT signature FROM journal_head").fetchone()[0]
        last = db.execute("SELECT id,signature FROM activity ORDER BY id DESC LIMIT 1").fetchone()
        if head != (last[1] if last else ""):
            raise RuntimeError("Activity journal head mismatch")
        fields = ((last[0] if last else 0)+1, float(created or time()), actor, action,
                  target, outcome, detail)
        signature = self.sign(head, fields)
        db.execute("INSERT INTO activity VALUES(?,?,?,?,?,?,?,?)", (*fields, signature))
        db.execute("UPDATE journal_head SET signature=?", (signature,))

    def event(self, *args, **kwargs):
        with closing(self.connect()) as db, db:
            self.write(db, *args, **kwargs)

    def verify(self, db):
        previous = ""
        for i, row in enumerate(db.execute("SELECT * FROM activity ORDER BY id"), 1):
            if row["id"] != i or not hmac.compare_digest(self.sign(previous, tuple(row)[:-1]), row[-1]):
                return False
            previous = row[-1]
        return db.execute("SELECT signature FROM journal_head").fetchone()[0] == previous

    def page(self, db, actor):
        conditions, values = [], []
        filters = {name: request.args.get(name, "").strip()[:150] for name in
                   ("q", "action", "outcome", "start", "end")}
        if filters["q"]:
            conditions.append("instr(lower(actor || ' ' || target || ' ' || detail), lower(?))>0")
            values.append(filters["q"])
        for key in ("action", "outcome"):
            if filters[key]:
                conditions.append(key + "=?")
                values.append(filters[key])
        for key, op in (("start", ">="), ("end", "<")):
            if filters[key]:
                try:
                    day = datetime.strptime(filters[key], "%Y-%m-%d").replace(tzinfo=IST)
                    values.append((day + timedelta(days=key == "end")).timestamp())
                except (ValueError, OverflowError):
                    abort(400)
                conditions.append("created" + op + "?")
        where = " WHERE " + " AND ".join(conditions) if conditions else ""
        sql = "SELECT * FROM activity" + where + " ORDER BY id DESC"
        export = request.args.get("export") == "csv"
        valid = None
        if export or request.args.get("verify"):
            db.execute("BEGIN")
            valid = self.verify(db)
            verified_through = db.execute("SELECT coalesce(max(id),0) FROM activity").fetchone()[0]
            db.commit()
        if export and valid:
            self.event(actor, "activity_export", "CSV", detail=f"Verified through event {verified_through}")
            sql = "SELECT * FROM activity" + where + (" AND " if where else " WHERE ") + "id<=? ORDER BY id DESC"
            values.append(verified_through)
            def rows():
                buf = io.StringIO()
                writer = csv.writer(buf)
                writer.writerow(["ID", "Time (IST)", "Actor", "Action", "Target", "Outcome", "Details"])
                yield "\ufeff" + buf.getvalue()
                with closing(self.connect()) as source:
                    for row in source.execute(sql, values):
                        buf.seek(0)
                        buf.truncate()
                        writer.writerow([row[0], stamp(row[1]), *map(csv_cell, tuple(row)[2:-1])])
                        yield buf.getvalue()
            return Response(stream_with_context(rows()), mimetype="text/csv",
                            headers={"Content-Disposition": "attachment; filename=adex-activity.csv"})
        page = min(1000000, max(1, request.args.get("page", 1, type=int)))
        entries = db.execute(sql + " LIMIT 51 OFFSET ?", [*values, (page-1)*50]).fetchall()
        actions = [r[0] for r in db.execute("SELECT DISTINCT action FROM activity ORDER BY action")]
        return render_template("activity.html", tab="activity", csrf=session["csrf"], filters=filters,
                               entries=entries[:50], more=len(entries)>50, page=page,
                               actions=actions, valid=valid, stamp=stamp)
