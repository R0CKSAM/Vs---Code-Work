"""Adex presentation controls. Permissions always refer to original workbook identities."""
from collections import defaultdict
from contextlib import closing
from datetime import datetime, timedelta
from functools import lru_cache
from io import BytesIO
import json
import unicodedata

import duckdb
from flask import abort, g, redirect, render_template, request, send_file, session, url_for

from channel_images import MAX_LOGO_BYTES, normalize_logo
from audit_trail import IST


def key(name):
    return "".join(unicodedata.normalize("NFKC", name).casefold().split())


@lru_cache(maxsize=2)
def source_gaps(path, revision):
    """Read original channel identities before report filtering. Cache by publication."""
    with duckdb.connect(config={"threads": 2}) as db:
        # Leading and trailing intervals matter too. Avoid a channel x date cross join.
        db.execute("""
            CREATE TEMP TABLE observed AS
            SELECT DISTINCT trim(channel) AS station, air_date::DATE AS observed_on
            FROM read_parquet(?) WHERE nullif(trim(channel),'') IS NOT NULL AND air_date IS NOT NULL
        """, [str(path)])
        first, last, channels = db.execute("""
            SELECT min(observed_on), max(observed_on), count(DISTINCT station) FROM observed
        """).fetchone()
        if not channels:
            return None
        ranges = db.execute("""
            WITH boundaries AS (
                SELECT station, observed_on FROM observed
                UNION ALL SELECT DISTINCT station, ?::DATE + 1 FROM observed
            ), intervals AS (
                SELECT station, coalesce(lag(observed_on) OVER (
                    PARTITION BY station ORDER BY observed_on
                ) + 1, ?::DATE) AS start_day, observed_on - 1 AS end_day FROM boundaries
            )
            SELECT station, start_day, end_day, end_day - start_day + 1
            FROM intervals WHERE start_day <= end_day ORDER BY end_day DESC, station
        """, [last, first]).fetchall()
    return dict(first=first, last=last, channels=channels, ranges=ranges,
                affected=sorted({row[0] for row in ranges}), missing=sum(row[3] for row in ranges))


class Catalog:
    def __init__(self, control):
        self.control = control
        self.path = control.uploads.snapshot
        self._totals = {}
        with closing(control.connect()) as db, db:
            db.executescript("""
                CREATE TABLE IF NOT EXISTS catalog (
                    source TEXT PRIMARY KEY, label TEXT NOT NULL, archived INTEGER NOT NULL DEFAULT 0,
                    logo BLOB, target TEXT REFERENCES catalog(source));
                CREATE TABLE IF NOT EXISTS hidden_days(day TEXT PRIMARY KEY);
                CREATE TABLE IF NOT EXISTS reporting_settings(name TEXT PRIMARY KEY, enabled INTEGER NOT NULL);
                CREATE TABLE IF NOT EXISTS catalog_state(id INTEGER PRIMARY KEY CHECK(id=1), revision INTEGER);
                INSERT OR IGNORE INTO catalog_state VALUES(1,0);
            """)

    def mount(self, app):
        @app.get("/admin/logo/<int:logo_id>")
        @self.control.auth.require_admin
        def logo(logo_id):
            if not g.owner:
                abort(403)
            row = g.db.execute("SELECT logo FROM catalog WHERE rowid=?", (logo_id,)).fetchone()
            if not row or not row[0]:
                abort(404)
            return send_file(BytesIO(row[0]), mimetype="image/png")

    def scope(self):
        """Only group identities when the entire active group is permitted."""
        db = g.db
        g.catalog_revision = db.execute("SELECT revision FROM catalog_state").fetchone()[0]
        uploads = self.control.uploads
        with uploads.lock:
            hidden = uploads.hidden_batches()
            if hidden:
                if uploads.all_legacy_hidden(hidden):
                    g.channel_scope = ()
                else:
                    g.hidden_batches = hidden
                g.catalog_revision = f"{g.catalog_revision}-{uploads.history.stat().st_mtime_ns}"
        if g.profile["role"]=="viewer" and self.viewer_delay():
            g.cutoff = (datetime.now(IST).date()-timedelta(days=1)).isoformat()
            g.catalog_revision = f"{g.catalog_revision}-{g.cutoff}"
        if not g.catalog_revision:
            return
        g.hidden_days = tuple(r[0] for r in db.execute("SELECT day FROM hidden_days ORDER BY day"))
        rules = db.execute("SELECT source,label,archived,target FROM catalog").fetchall()
        archived = {r["source"] for r in rules if r["archived"]}
        if archived:
            scope = g.get("channel_scope")
            g.channel_scope = tuple(sorted(set(self.control.channels() if scope is None else scope)-archived))
        allowed = set(g.channel_scope) if g.get("channel_scope") is not None else None
        groups = defaultdict(set)
        labels = {}
        for r in rules:
            labels[r["source"]] = r["label"]
            if r["target"]:
                groups[r["target"]].add(r["source"])
        for target, sources in groups.items():
            if allowed is None or sources | {target} <= allowed:
                for source in sources:
                    labels[source] = labels[target]
        g.channel_names = {s: v for s, v in labels.items() if s != v and (allowed is None or s in allowed)}

    def viewer_delay(self):
        return bool(g.db.execute("SELECT 1 FROM reporting_settings WHERE name='delay' AND enabled=1").fetchone())

    def data(self, by_day=False):
        if not self.path.exists():
            return {}
        revision = self.path.stat().st_mtime_ns
        cached = self._totals.get(by_day)
        if cached and cached[0] == revision:
            return cached[1]
        column = "air_date" if by_day else "trim(channel)"
        with duckdb.connect(config={"threads":2}) as db:
            rows = db.execute(f"""SELECT {column},count(*),sum(airtime)::BIGINT,
                                     count(DISTINCT {'channel' if by_day else 'air_date'})
                                     FROM read_parquet(?) GROUP BY 1 ORDER BY 1 DESC""",
                              [str(self.path)]).fetchall()
        totals = {r[0]:r[1:] for r in rows}
        self._totals[by_day] = revision, totals
        return totals

    def entries(self):
        items = {name:dict(source=name,label=name,archived=False,target=None)
                 for name in self.control.channels()}
        for row in g.db.execute("SELECT rowid AS id,source,label,archived,target,logo IS NOT NULL AS branded FROM catalog"):
            items[row["source"]] = dict(row)
        return items

    def gaps(self):
        audit = source_gaps(self.path, self.path.stat().st_mtime_ns) if self.path.is_file() else None
        selected = request.args.get("channel", "")
        if not audit or selected not in audit["affected"]:
            selected = ""
        rows = [row for row in audit["ranges"] if not selected or row[0] == selected] if audit else []
        return render_template("source_gaps.html", tab="gaps", audit=audit, rows=rows, selected=selected)

    def page(self, tab):
        db = g.db
        by_day = tab == "dates"
        data = self.data(by_day)
        entries = self.entries() if not by_day else {}
        hidden = {r[0] for r in db.execute("SELECT day FROM hidden_days")}
        rev = db.execute("SELECT revision FROM catalog_state").fetchone()[0]
        version = f"{self.path.stat().st_mtime_ns if self.path.exists() else 0}-{rev}"
        if request.method == "POST":
            actor = g.user["username"]
            op = request.form.get("operation")
            subject = request.form.get("source","")
            allowed = {"hide","show","delay","immediate"} if by_day else {"add","save","archive","restore","merge","undo"}
            if op not in allowed:
                abort(400)
            with db:
                db.execute("BEGIN IMMEDIATE")
                try:
                    if request.form.get("version") != version or db.execute(
                            "SELECT revision FROM catalog_state").fetchone()[0] != rev:
                        raise ValueError("Reporting settings changed. Refresh the page and try again.")
                    if op in {"delay","immediate"}:
                        if not g.owner:
                            abort(403)
                        db.execute("INSERT OR REPLACE INTO reporting_settings VALUES('delay',?)",(op=="delay",))
                        detail = "Viewer date limit"
                    elif by_day:
                        if subject not in (set(data) if op=="hide" else hidden):
                            raise ValueError("Choose an available date.")
                        sql = "INSERT OR IGNORE INTO hidden_days VALUES(?)" if op=="hide" else "DELETE FROM hidden_days WHERE day=?"
                        db.execute(sql,(subject,))
                        detail = ""
                    else:
                        detail = self.apply(entries, subject, op)
                    db.execute("UPDATE catalog_state SET revision=revision+1")
                    self.control.journal.write(db,actor,tab+"_"+op,subject,detail=detail)
                    message = "Reporting settings saved."
                except ValueError as exc:
                    db.rollback()
                    message = str(exc)
                    self.control.journal.write(db,actor,tab+"_"+op,subject,"rejected",message)
            session["admin_feedback"] = message
            return redirect(url_for("admin",tab=tab,q=request.args.get("q") or None),code=303)

        query = request.args.get("q","").strip().casefold()[:120]
        selected = entries.get(request.args.get("edit"))
        target = entries.get(request.args.get("target"))
        preview = None
        if selected and target and self.path.exists():
            members = [s for s,v in entries.items() if v["target"]==target["source"]] + [target["source"]]
            with duckdb.connect(config={"threads":2}) as conn:
                overlap = conn.execute("""SELECT count(DISTINCT air_date) FROM read_parquet(?)
                   WHERE trim(channel)=? AND air_date IN (SELECT air_date FROM read_parquet(?)
                   WHERE trim(channel) IN (SELECT unnest(?::VARCHAR[])))""",
                   [str(self.path),selected["source"],str(self.path),members]).fetchone()[0]
            preview = (overlap,sum(data.get(s,(0,0))[1] for s in set(members+[selected["source"]])))
        if by_day:
            names = sorted((s for s in set(data)|hidden if query in s),reverse=True)
        else:
            names = sorted((s for s,v in entries.items() if query in (s+" "+v["label"]).casefold()),
                           key=str.casefold)
        return render_template("catalog.html",tab=tab,csrf=session["csrf"],entries=entries,names=names,
                               data=data,query=query,hidden=hidden,selected=selected,target=target,
                               preview=preview,version=version,delay=self.viewer_delay(),message=session.pop("admin_feedback",""))

    def apply(self, entries, source, op):
        db = g.db
        current = entries.get(source)
        if op != "add" and not current:
            raise ValueError("Unknown channel.")
        if op == "add" and current:
            raise ValueError("This channel is already registered.")
        label = " ".join(request.form.get("label",source).split())
        if op in {"add","save"}:
            if not label or len(label)>120 or (op=="add" and label!=source):
                raise ValueError("Enter a channel name of 1–120 characters with single spaces.")
            if any(key(label) in {key(s),key(v["label"])} for s,v in entries.items() if s!=source):
                raise ValueError("This name is in use. Choose a unique name or preview a merge.")
        if source=="India TV" and (op=="merge" or (op=="save" and label!=source)):
            raise ValueError("India TV is the reference channel. Keep its reporting name.")
        db.execute("INSERT OR IGNORE INTO catalog(source,label) VALUES(?,?)",(source,source))
        details = dict(previous=current)
        if op in {"add","save"}:
            upload = request.files.get("logo")
            reset = request.form.get("clear_logo")
            if upload and upload.filename and reset:
                raise ValueError("Choose a replacement or remove the logo.")
            if reset or (upload and upload.filename):
                image = None if reset else normalize_logo(upload.read(MAX_LOGO_BYTES+1))
                db.execute("UPDATE catalog SET logo=? WHERE source=?",(image,source))
                details["logo"] = "removed" if reset else "updated"
            db.execute("UPDATE catalog SET label=? WHERE source=?",(label,source))
            details["label"] = label
        elif op in {"archive","restore"}:
            db.execute("UPDATE catalog SET archived=? WHERE source=?", (op=="archive",source))
        elif op=="undo":
            db.execute("UPDATE catalog SET target=NULL WHERE source=?",(source,))
        elif op=="merge":
            target = request.form.get("target")
            if (target not in entries or target==source or entries[target]["archived"] or current["archived"]
                    or current["target"] or entries[target]["target"]
                    or any(v["target"]==source for v in entries.values())):
                raise ValueError("Choose two distinct active channels. Undo any conflicting merges first.")
            db.execute("INSERT OR IGNORE INTO catalog(source,label) VALUES(?,?)",(target,target))
            db.execute("UPDATE catalog SET target=? WHERE source=?",(target,source))
            details["target"] = target
        return json.dumps(details,ensure_ascii=False)
