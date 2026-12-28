"""Single-process, append-only Excel review queue for the local Adex preview."""
import hashlib
import json
import logging
import os
import shutil
import re
from datetime import datetime
from pathlib import Path
from threading import Lock, Thread
from uuid import uuid4

import duckdb
from flask import abort, g, jsonify, redirect, render_template, request, send_file, session, url_for

from daily_workbook import validate
from report_dates import build_calendar

LIMIT = 100 * 1024 * 1024
DB_CONFIG = {"threads": 2, "memory_limit": "1GB"}


def totals(db, path, *, exclude=()):
    if not path.exists():
        return dict(rows=0, seconds=0, channels=0, start=None, end=None)
    where = " WHERE coalesce(adex_batch,'') NOT IN (SELECT unnest(?::VARCHAR[]))" if exclude else ""
    row = db.execute("""
        SELECT count(*), coalesce(sum(airtime),0)::BIGINT, count(DISTINCT channel), min(air_date), max(air_date)
        FROM read_parquet(?)
    """ + where, [str(path), list(exclude)] if exclude else [str(path)]).fetchone()
    return dict(zip(("rows", "seconds", "channels", "start", "end"), row))


def skip_inhouse_retags(db):
    """Pair unmatched copies once, only when the mapped fields differ solely by Inhouse."""
    # An old copy also present in the upload cannot cancel another legitimate spot.
    db.execute("""
        CREATE TEMP TABLE unmatched AS
        WITH copies AS (SELECT source_key, count(*) AS n FROM incoming GROUP BY 1)
        SELECT e.* FROM existing e
        SEMI JOIN additions USING (channel, air_date, airtime)
        LEFT JOIN copies c USING (source_key)
        QUALIFY row_number() OVER (PARTITION BY e.source_key) > coalesce(c.n, 0)
    """)
    # Compare complete row values, including nullable dimensions. Only the import
    # identifiers and the tag itself are outside the comparison.
    fields = ", ".join('"' + name.replace('"', '""') + '"' for name in db.table("additions").columns
                       if name not in {"source_key", "adex_batch", "inhouse"})
    db.execute(f"""
        CREATE TEMP TABLE retags AS
        WITH fresh AS (
            SELECT rowid AS id, airtime, inhouse, row({fields}) AS spot,
                   row_number() OVER (PARTITION BY {fields} ORDER BY source_key) AS seq
            FROM additions SEMI JOIN unmatched USING (channel, air_date, airtime)
        ), previous AS (
            SELECT inhouse, row({fields}) AS spot,
                   row_number() OVER (PARTITION BY {fields} ORDER BY source_key) AS seq
            FROM unmatched
        )
        SELECT f.id, f.airtime FROM fresh f JOIN previous p USING (spot, seq)
        WHERE f.inhouse IS DISTINCT FROM p.inhouse
    """)
    db.execute("DELETE FROM additions WHERE rowid IN (SELECT id FROM retags)")
    return db.execute("SELECT count(*), coalesce(sum(airtime),0)::BIGINT FROM retags").fetchone()


def prepare(source, snapshot, candidate, batch_id):
    """Keep the excess copies of each source row above the published multiplicity."""
    with duckdb.connect(config=DB_CONFIG) as db:
        db.execute("SET VARIABLE batch = ?",[batch_id])
        db.read_parquet(str(source)).project("*,getvariable('batch') AS adex_batch").create_view("incoming")
        if not snapshot.is_file():
            source_data = totals(db, source)
            verify_weeks(db, source)
            db.sql("SELECT * FROM incoming").write_parquet(str(candidate),compression="zstd")
            return dict(added=source_data["rows"], added_seconds=source_data["seconds"], overlap=0)
        before = totals(db, snapshot)
        db.read_parquet(str(snapshot)).create_view("existing")
        db.execute("""
            CREATE TEMP TABLE additions AS
            WITH counted AS (
                SELECT source_key, count(*) AS copies FROM existing GROUP BY 1
            )
            SELECT i.* FROM incoming i LEFT JOIN counted c USING (source_key)
            QUALIFY row_number() OVER (PARTITION BY i.source_key) > coalesce(c.copies, 0)
        """)
        added, seconds, overlap = db.execute("""
            SELECT count(*), coalesce(sum(airtime),0)::BIGINT, count(*) FILTER (WHERE seen IS NOT NULL)
            FROM additions LEFT JOIN (
                SELECT DISTINCT channel, air_date, true AS seen FROM existing
            ) USING (channel, air_date)
        """).fetchone()
        retagged = retagged_seconds = 0
        if overlap:
            retagged, retagged_seconds = skip_inhouse_retags(db)
            added -= retagged
            seconds -= retagged_seconds
            overlap -= retagged
        if added:
            db.sql("SELECT * FROM existing UNION ALL BY NAME SELECT * FROM additions").write_parquet(
                str(candidate), compression="zstd")
            after = totals(db, candidate)
            verify_weeks(db, candidate)
            if (after["rows"], after["seconds"]) != (before["rows"]+added, before["seconds"]+seconds):
                raise ValueError("Totals did not reconcile. The published dataset is unchanged.")
        return dict(added=added, added_seconds=seconds, overlap=overlap,
                    retagged=retagged, retagged_seconds=retagged_seconds)


def verify_weeks(db, path):
    rows = db.execute("SELECT DISTINCT air_date, year_week FROM read_parquet(?) ORDER BY 1",
                      [str(path)]).fetchall()
    build_calendar(rows)


def local_time():
    return datetime.now().strftime("%d %b %Y, %H:%M")


class Uploads:
    def __init__(self, root):
        self.root = Path(root)
        self.root.mkdir(parents=True, exist_ok=True)
        self.snapshot = self.root / "adex.parquet"
        self.history = self.root / "history.json"
        self.candidate = self.root / "review.parquet"
        self.versions = self.root / "versions"
        self.versions.mkdir(exist_ok=True)
        self.sources = self.root / "sources"
        self.sources.mkdir(exist_ok=True)
        self.on_event = None
        self.live_cache = None
        self.visible_cache = None
        self.lock = Lock()
        self.jobs = json.loads(self.history.read_text("utf-8")) if self.history.exists() else []
        with duckdb.connect(config=DB_CONFIG) as db:
            self.published = totals(db, self.snapshot)
        if self.current and self.current["state"] in {"checking", "publishing"}:
            published = self.current["state"] == "publishing" and not self.candidate.exists()
            if published:
                self.update(state="published")
            else:
                self.update(state="failed", error="The preview stopped during import. Upload the file again.")
            self.clean()

    @property
    def current(self):
        return self.jobs[0] if self.jobs else None

    def clean(self):
        for name in ("upload.xlsx", "upload.csv", "incoming.parquet", "review.parquet"):
            (self.root / name).unlink(missing_ok=True)

    def persist(self):
        tmp = self.history.with_suffix(".new")
        tmp.write_text(json.dumps(self.jobs), encoding="utf-8")
        tmp.replace(self.history)

    def update(self, **fields):
        self.current.update(fields)
        self.persist()
        if self.on_event and "state" in fields:
            job = self.current
            state = fields["state"]
            self.on_event(job.get("decided_by",job["actor"]), "workbook_"+state, job["name"],
                          "failed" if state=="failed" else "success",
                          json.dumps({k:job[k] for k in ("id","digest","rows","added","skipped","error","source_version") if k in job}))

    def backup(self):
        if not self.snapshot.exists():
            return
        key = uuid4().hex
        path = self.versions / (key+".parquet")
        shutil.copyfile(self.snapshot,path)
        with path.open("rb") as f:
            digest = hashlib.file_digest(f,"sha256").hexdigest()
        data = dict(id=key,created=local_time(),digest=digest,**self.published)
        temp = path.with_suffix(".new")
        temp.write_text(json.dumps(data),encoding="utf-8")
        temp.replace(path.with_suffix(".json"))

    def backups(self):
        for path in sorted(self.versions.glob("*.json"),key=lambda p:p.stat().st_mtime_ns,reverse=True):
            yield json.loads(path.read_text("utf-8"))

    def restore(self, key, actor, current_id):
        with self.lock:
            if not self.current or self.current["id"]!=current_id or self.current["state"] in {"review","checking","publishing"}:
                raise ValueError("Refresh the page and finish any pending review first.")
            if not re.fullmatch("[a-f0-9]{32}",key):
                raise ValueError("Choose an available snapshot.")
            path = self.versions / (key+".parquet")
            if not path.exists() or not path.with_suffix(".json").exists():
                raise ValueError("Snapshot unavailable.")
            meta = json.loads(path.with_suffix(".json").read_text("utf-8"))
            shutil.copyfile(path,self.candidate)
            with self.candidate.open("rb") as f:
                digest = hashlib.file_digest(f,"sha256").hexdigest()
            if digest != meta["digest"]:
                raise ValueError("The snapshot failed verification.")
            with duckdb.connect(config=DB_CONFIG) as db:
                new_totals = totals(db,self.candidate)
                verify_weeks(db, self.candidate)
            if any(meta[k]!=value for k,value in new_totals.items()):
                raise ValueError("Snapshot totals do not match.")
            self.backup()
            self.jobs.insert(0,dict(id=uuid4().hex,name="Restore "+meta["created"],source_version=key,
                                    actor=actor,created=local_time(),**new_totals))
            self.publish(actor,new_totals)

    def start(self, file, actor):
        if not file or not file.filename or not file.filename.lower().endswith(".xlsx"):
            raise ValueError("Select an .xlsx workbook.")
        with self.lock:
            if self.current and self.current["state"] in {"checking", "review", "publishing"}:
                raise ValueError("Finish the current upload before adding another.")
            self.clean()
            source = self.root / "upload.xlsx"
            file.save(source)
            size = source.stat().st_size
            if not 0 < size <= LIMIT:
                source.unlink()
                raise ValueError("Choose a nonempty file up to 100 MB.")
            with source.open("rb") as stream:
                digest = hashlib.file_digest(stream, "sha256").hexdigest()
            previous = None
            for j in self.jobs:
                if j["state"]=="published" and ("source_version" in j or "removed_batch" in j):
                    break
                if j.get("digest")==digest and j["state"]=="published":
                    previous = j
                    break
            self.jobs.insert(0, dict(id=uuid4().hex, name=Path(file.filename).name[:200],
                                     actor=actor, created=local_time(), digest=digest, size=size))
            if previous:
                source.unlink()
                self.update(state="duplicate", rows=previous["rows"], added=0,
                            skipped=previous["rows"], error="This exact workbook was already published.")
                return
            self.update(state="checking", processed=0)
            Thread(target=self.check, args=(source,), daemon=True).start()

    def check(self, source):
        def progress(count):
            with self.lock:
                self.current["processed"] = count
        incoming = self.root / "incoming.parquet"
        try:
            stats = validate(source, incoming, progress)
            stats.update(prepare(incoming, self.snapshot, self.candidate,self.current["id"]))
            source.replace(self.sources / (self.current["id"]+".xlsx"))
            stats["retained_file"] = True
            stats["tracked"] = True
            stats["skipped"] = stats["rows"] - stats["added"]
            if not stats["added"]:
                stats["error"] = ("No new rows. Published Inhouse tags were kept." if stats.get("retagged")
                                  else "Every row already exists. Nothing was appended.")
            state = "review" if stats["added"] else "duplicate"
        except Exception as exc:
            if not isinstance(exc, ValueError):
                logging.exception("Workbook validation failed")
            stats = dict(error=str(exc)[:240] if isinstance(exc, ValueError)
                         else "Cannot read this workbook. Check the Excel format and lookup files.")
            state = "failed"
        finally:
            source.unlink(missing_ok=True)
            incoming.unlink(missing_ok=True)
        with self.lock:
            self.update(state=state, **stats)

    def finish(self, job_id, action, actor, *, own_only=False):
        with self.lock:
            job = self.current
            if own_only and (not job or job["actor"] != actor):
                abort(403)
            if not job or job["id"] != job_id or job["state"] != "review":
                raise ValueError("This review has expired. Check the latest upload.")
            if action == "discard":
                self.update(state="discarded", decided_by=actor, decided_at=local_time())
                self.clean()
                return
            if action != "publish":
                abort(400)
            with duckdb.connect(config=DB_CONFIG) as db:
                new_totals = totals(db, self.candidate)
            if (new_totals["rows"] != self.published["rows"] + job["added"] or
                    new_totals["seconds"] != self.published["seconds"] + job["added_seconds"]):
                raise ValueError("The preview changed. Discard it and upload the file again.")
            self.backup()
            self.publish(actor,new_totals)

    def publish(self, actor, new_totals):
        self.update(state="publishing", decided_by=actor, published_at=local_time())
        try:
            os.utime(self.candidate)
            self.candidate.replace(self.snapshot)
        except OSError:
            if "source_version" in self.current or "removed_batch" in self.current:
                self.update(state="failed", error="The dataset was busy. Retry the operation.")
            else:
                self.update(state="review")
            raise ValueError("The dataset is in use. Wait a moment and retry.") from None
        self.published = new_totals
        self.live_cache = self.visible_cache = None
        self.update(state="published")

    def find_job(self, job_id):
        if not re.fullmatch("[a-f0-9]{32}",job_id or ""):
            raise ValueError("Invalid upload reference.")
        job = next((j for j in self.jobs if j["id"]==job_id),None)
        if not job:
            raise ValueError("Upload not found.")
        return job

    @staticmethod
    def legacy_upload(job):
        return (job["state"] == "published" and not job.get("tracked")
                and "source_version" not in job and "removed_batch" not in job)

    def batch_map(self):
        """Map history IDs to stored batch keys. Only a verified single import owns untagged rows."""
        if not self.snapshot.is_file():
            return {}
        revision = self.snapshot.stat().st_mtime_ns
        if self.live_cache and self.live_cache[0] == revision:
            return self.live_cache[1]
        with duckdb.connect(config=DB_CONFIG) as db:
            table = db.read_parquet(str(self.snapshot))
            batches = {}
            if "adex_batch" in table.columns:
                batches = {key:key for (key,) in table.project("adex_batch").distinct().fetchall() if key}
            legacy = [job for job in self.jobs if self.legacy_upload(job)]
            if len(legacy) == 1:
                job = legacy[0]
                untagged = totals(db, self.snapshot, exclude=tuple(batches)) if batches else self.published
                if (untagged["rows"] and job.get("added") == untagged["rows"]
                        and job.get("added_seconds") == untagged["seconds"]
                        and all(job.get(k) == v for k, v in untagged.items())):
                    batches[job["id"]] = ""
        self.live_cache = revision, batches
        return batches

    def live_batches(self):
        return set(self.batch_map())

    def hidden_batches(self):
        archived = {j["id"] for j in self.jobs if j.get("archived") and j["state"] == "published"}
        if not archived:
            return ()
        batches = self.batch_map()
        return tuple(sorted(batches[key] for key in archived.intersection(batches)))

    def all_legacy_hidden(self, hidden):
        # Legacy-only snapshots have no adex_batch column for SQL to filter on.
        return "" in hidden and len(hidden) == len(self.batch_map())

    def visible_totals(self):
        hidden = self.hidden_batches()
        if not hidden:
            return self.published
        if self.visible_cache and self.visible_cache[0] == hidden:
            return self.visible_cache[1]
        if self.all_legacy_hidden(hidden):
            visible = dict(rows=0, seconds=0, channels=0, start=None, end=None)
        else:
            with duckdb.connect(config=DB_CONFIG) as db:
                visible = totals(db, self.snapshot, exclude=hidden)
        self.visible_cache = hidden, visible
        return visible

    def review_rows(self, current):
        if not current or current["state"]!="review" or not current.get("tracked"):
            return []
        with duckdb.connect(config=DB_CONFIG) as db:
            return db.execute("""SELECT trim(channel),count(distinct air_date),count(*),
                      sum(airtime)::BIGINT FROM read_parquet(?) WHERE adex_batch=?
                      GROUP BY 1 ORDER BY 4 DESC,1""",[str(self.candidate),current["id"]]).fetchall()

    def source_file(self, job):
        path = self.sources / (job["id"]+".xlsx")
        if not job.get("retained_file") or not path.is_file():
            raise ValueError("No original file is available for this upload.")
        with path.open("rb") as f:
            if hashlib.file_digest(f,"sha256").hexdigest()!=job["digest"]:
                raise ValueError("Workbook verification failed.")
        return path

    def manage_file(self, job_id, action, actor, expected):
        with self.lock:
            job = self.find_job(job_id)
            if self.current["id"]!=expected or self.current["state"] in {"checking","review","publishing"}:
                raise ValueError("Finish the active review or refresh this page first.")
            if action=="unpublish":
                if not job.get("tracked") or job["state"]!="published" or job_id not in self.live_batches():
                    raise ValueError("Only tracked publications can be withdrawn individually.")
                with duckdb.connect(config=DB_CONFIG) as db:
                    table = db.read_parquet(str(self.snapshot))
                    if "adex_batch" not in table.columns:
                        raise ValueError("This snapshot predates individual upload tracking.")
                    table.create_view("published_rows")
                    db.execute("SET VARIABLE removing = ?",[job_id])
                    db.sql("SELECT * FROM published_rows WHERE adex_batch IS DISTINCT FROM getvariable('removing')").write_parquet(
                        str(self.candidate),compression="zstd")
                    after = totals(db,self.candidate)
                if (self.published["rows"]-after["rows"],self.published["seconds"]-after["seconds"]) != (
                        job["added"],job["added_seconds"]):
                    self.candidate.unlink(missing_ok=True)
                    raise ValueError("The selected upload is absent or its totals changed.")
                self.backup()
                self.jobs.insert(0,dict(id=uuid4().hex,name="Withdraw "+job["name"],removed_batch=job_id,
                                        actor=actor,created=local_time(),**after))
                self.publish(actor,after)
            elif action in {"archive","unarchive"}:
                if action=="archive" and self.legacy_upload(job) and job_id not in self.live_batches():
                    raise ValueError("Cannot identify this workbook’s rows safely. No data was changed.")
                previous = job.get("archived", False)
                job["archived"] = action=="archive"
                try:
                    self.persist()
                except OSError:
                    job["archived"] = previous
                    raise
            elif action=="delete_file":
                if not job.get("archived") or job_id in self.live_batches():
                    raise ValueError("Withdraw and archive the upload before deleting its source file.")
                self.source_file(job).unlink()
                job["retained_file"] = False
                self.persist()
            else:
                abort(400)
            if self.on_event:
                self.on_event(actor,"workbook_"+action,job["name"],detail=job["id"])

    def page(self):
        with self.lock:
            archived = request.args.get("archive")=="1"
            actor = g.user["username"]
            own = bool(g.get("uploader"))
            history = [job for job in self.jobs if bool(job.get("archived"))==archived and
                       (not own or job["actor"]==actor)]
            busy = self.current and self.current["state"] in {"review","checking","publishing"}
            current = self.current if not own or (self.current and self.current["actor"]==actor) else None
            page = max(1,min(request.args.get("page",1,type=int),max(1,(len(history)+29)//30)))
            visible = self.visible_totals()
            return render_template("uploads.html", csrf=session["csrf"], current=current,
                                   jobs=history[(page-1)*30:page*30],page=page,total=len(history),
                                   busy=busy,archived=archived,latest=self.current["id"] if self.current else "",
                                   live=self.live_batches(),summary=self.review_rows(current),
                                   backups=self.backups() if g.get("owner") else (),
                                   published=visible, excluded_rows=self.published["rows"]-visible["rows"], tab="uploads",
                                   message=session.pop("admin_feedback", ""))


def register(app, uploads, auth):
    app.config["WORKBOOK_ADMIN"] = uploads

    @app.get("/admin/workbooks/<job_id>/file")
    @auth.require_login
    def workbook_file(job_id):
        with uploads.lock:
            try:
                job = uploads.find_job(job_id)
                if g.user["role"]!="admin" and not (g.get("uploader") and job["actor"]==g.user["username"]):
                    abort(403)
                path = uploads.source_file(job)
            except ValueError:
                abort(404)
            uploads.on_event(g.user["username"],"workbook_download",job["name"],detail=job_id)
            return send_file(path,as_attachment=True,download_name=job["name"])

    @app.post("/admin/workbooks")
    @auth.require_login
    def workbook_action():
        if g.user["role"]!="admin" and not g.get("uploader"):
            abort(403)
        try:
            op = request.form.get("operation")
            if op == "restore":
                if not g.get("owner"):
                    abort(403)
                uploads.restore(request.form.get("version",""),g.user["username"],request.form.get("id"))
            elif op == "upload":
                uploads.start(request.files.get("workbook"), g.user["username"])
            elif op in {"archive","unarchive","unpublish","delete_file"}:
                if g.get("uploader") or (op in {"unpublish","delete_file"} and not g.get("owner")):
                    abort(403)
                uploads.manage_file(request.form.get("id"),op,g.user["username"],request.form.get("latest"))
                session["admin_feedback"] = {"archive":"Moved to archive.","unarchive":"Returned to upload history.",
                    "unpublish":"Publication withdrawn. Other uploads are unchanged.",
                    "delete_file":"Original workbook deleted. Published data is unchanged."}[op]
            else:
                uploads.finish(request.form.get("id"), op, g.user["username"], own_only=g.get("uploader"))
        except (ValueError,OSError) as exc:
            message = str(exc) if isinstance(exc,ValueError) else "Storage unavailable. Check disk space and retry."
            uploads.on_event(g.user["username"],"workbook_action",op or "unknown","rejected",message)
            session["admin_feedback"] = message
        return redirect(url_for("admin"), code=303)

    @app.get("/admin/workbooks/status")
    @auth.require_login
    def workbook_status():
        if g.user["role"]!="admin" and not g.get("uploader"):
            abort(403)
        with uploads.lock:
            job = uploads.current or {}
            if g.get("uploader") and job and job["actor"]!=g.user["username"]:
                abort(403)
            return jsonify(state=job.get("state"), processed=job.get("processed", 0))
