"""Single-process Excel review queue for the local Adex preview."""
import hashlib
import json
import logging
import os
import shutil
import re
from datetime import datetime
from pathlib import Path
from tempfile import TemporaryFile
from threading import Lock, Thread, Timer
from uuid import uuid4

import duckdb
from flask import abort, g, jsonify, redirect, render_template, request, send_file, session, url_for
from werkzeug.datastructures import FileStorage

from daily_workbook import validate
from smart_upload import plan, fingerprint, change_book
from report_dates import build_calendar
from preview_8850.reference_workbooks import (
    REFERENCES, REFERENCE_LIMIT, reference_version, review_reference, save_reference,
)

LIMIT = 100 * 1024 * 1024
PART_SIZE = 768 * 1024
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


def prepare(source, snapshot, candidate, batch_id, *, legacy=None, hidden=(), changes=None):
    changes = changes or candidate.with_name("changes.parquet")
    with duckdb.connect(config=DB_CONFIG) as db:
        before = totals(db, snapshot)
        signature = fingerprint(snapshot)
        stats = plan(db, source, snapshot, candidate, batch_id, legacy, hidden, changes)
        stats["baseline"] = signature
        for replace in (False, True):
            if not (stats["missing"] if replace else stats["added"] or stats["updated"]):
                continue
            path = candidate.with_name("replacement.parquet") if replace else candidate
            count = before["rows"] + stats["added"]
            if replace:
                count += stats["ambiguous"] - stats["missing"]
            seconds = before["seconds"] + stats["replace_seconds" if replace else "net_seconds"]
            verify_weeks(db, path)
            after = totals(db, path)
            if (after["rows"], after["seconds"]) != (count, seconds):
                raise ValueError("Totals did not reconcile. The published dataset is unchanged.")
            stats["replace_hash" if replace else "review_hash"] = fingerprint(path)
        return stats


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
        self.lookups = self.root / "lookups"
        self.snapshot = self.root / "adex.parquet"
        self.history = self.root / "history.json"
        self.candidate = self.root / "review.parquet"
        self.replacement = self.root / "replacement.parquet"
        self.versions = self.root / "versions"
        self.versions.mkdir(exist_ok=True)
        self.sources = self.root / "sources"
        self.sources.mkdir(exist_ok=True)
        self.on_event = None
        self.on_publish = None
        self.live_cache = None
        self.visible_cache = None
        self.lock = Lock()
        self.jobs = json.loads(self.history.read_text("utf-8")) if self.history.exists() else []
        with duckdb.connect(config=DB_CONFIG) as db:
            self.published = totals(db, self.snapshot)
        if self.current and self.current["state"] in {"checking", "publishing"}:
            pending = self.replacement if self.current.get("removed") else self.candidate
            published = self.current["state"] == "publishing" and not pending.exists()
            if published:
                self.update(state="published")
            else:
                self.update(state="failed", error="The preview stopped during import. Upload the file again.")
            self.clean()

    @property
    def current(self):
        return self.jobs[0] if self.jobs else None

    def clean(self):
        for name in ("upload.xlsx", "upload.csv", "incoming.parquet", "review.parquet", "replacement.parquet"):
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
                          json.dumps({k:job[k] for k in ("id","digest","rows","added","skipped","updated","removed","ambiguous","net_seconds","error","source_version") if k in job}))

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

    def reference_status(self):
        for key, name in REFERENCES.items():
            path = self.lookups / name
            modified = datetime.fromtimestamp(path.stat().st_mtime).strftime("%d %b %Y, %H:%M") if path.is_file() else None
            yield dict(key=key, name=name, modified=modified)

    def apply_reference(self, stream, review, actor):
        with self.lock:
            if self.current and self.current["state"] in {"checking", "review", "publishing"}:
                raise ValueError("Finish the dashboard workbook review before changing references.")
            save_reference(self.lookups, stream, review)
            if self.on_event:
                self.on_event(actor, "reference_saved", review["name"], detail=json.dumps(review))

    def start(self, file, actor, expected_references=None):
        if not file or not file.filename or not file.filename.lower().endswith(".xlsx"):
            raise ValueError("Select an .xlsx workbook.")
        with self.lock:
            if self.current and self.current["state"] in {"checking", "review", "publishing"}:
                raise ValueError("Finish the current upload before adding another.")
            references = reference_version(self.lookups)
            if expected_references is not None and references != expected_references:
                raise ValueError("References changed during upload. Please upload the workbook again.")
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
                if j["state"]=="published" and ("source_version" in j or "removed_batch" in j or j.get("updated") or j.get("missing") or j.get("removed")):
                    break
                if j.get("digest")==digest and j["state"]=="published" and j.get("references")==references:
                    previous = j
                    break
            self.jobs.insert(0, dict(id=uuid4().hex, name=Path(file.filename).name[:200],
                                     actor=actor, created=local_time(), digest=digest, size=size, references=references))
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
        job_id = self.current["id"]
        changes = self.sources / (job_id + ".parquet")
        try:
            stats = validate(source, incoming, progress)
            if self.current["references"] != reference_version(self.lookups):
                raise ValueError("Reference files changed during validation. Please retry.")
            legacy = next((k for k,v in self.batch_map().items() if v == ""), None)
            hidden = tuple(legacy if v == "" and legacy else v for v in self.hidden_batches())
            stats.update(prepare(incoming, self.snapshot, self.candidate, job_id,
                                 legacy=legacy, hidden=hidden, changes=changes))
            stats["skipped"] = stats["rows"] - stats["added"] - stats["updated"] - stats["ambiguous"]
            if stats["added"] or stats["updated"] or stats["missing"]:
                source.replace(self.sources / (job_id+".xlsx"))
                stats.update(retained_file=True, tracked=True, has_changes=True)
                state = "review"
            else:
                changes.unlink(missing_ok=True)
                stats["error"] = "All rows match after dashboard mapping. Nothing changed."
                state = "duplicate"
        except Exception as exc:
            if not isinstance(exc, ValueError):
                logging.exception("Workbook validation failed")
            stats = dict(error=str(exc)[:240] if isinstance(exc, ValueError)
                         else "Cannot read this workbook. Check the Excel format and lookup files.")
            state = "failed"
        finally:
            try:
                if state == "failed":
                    changes.unlink(missing_ok=True)
                    self.clean()
                else:
                    source.unlink(missing_ok=True)
                    incoming.unlink(missing_ok=True)
            except OSError:
                logging.exception("Cannot clean workbook scratch files for %s", job_id)
        with self.lock:
            self.update(state=state, **stats)

    def finish(self, job_id, action, actor, *, confirmed=False):
        with self.lock:
            job = self.current
            if not job or job["id"] != job_id or job["state"] != "review":
                raise ValueError("This review has expired. Check the latest upload.")
            if action == "discard":
                self.update(state="discarded", decided_by=actor, decided_at=local_time())
                self.clean()
                return
            if action not in {"publish","replace"}:
                abort(400)
            replace = action == "replace"
            if not job.get("smart"):
                raise ValueError("This review predates Smart Upload. Discard it and check the file again.")
            if replace and (not confirmed or not job["missing"]):
                raise ValueError("Confirm the file is complete for every listed channel and date.")
            path = self.replacement if replace else self.candidate
            expected = job.get("replace_hash" if replace else "review_hash")
            if not expected or fingerprint(path) != expected or fingerprint(self.snapshot) != job["baseline"]:
                raise ValueError("The publication or review changed. Discard this review and upload again.")
            with duckdb.connect(config=DB_CONFIG) as db:
                new_totals = totals(db, path)
            self.backup()
            original = dict(job)
            if replace:
                # Keep both reviewed options until the atomic file swap succeeds.
                job.update(removed=job["missing"], added=job["added"]+job["ambiguous"],
                           added_seconds=job["added_seconds"]+job["ambiguous_seconds"],
                           net_seconds=job["replace_seconds"], selected_delta=job["replace_selected_delta"])
            try:
                self.publish(actor, new_totals, path)
            except ValueError:
                # A busy file must never apply the replacement counters twice on retry.
                self.jobs[0] = original
                self.persist()
                raise
            self.clean()

    def publish(self, actor, new_totals, path=None):
        path = path or self.candidate
        self.update(state="publishing", decided_by=actor, published_at=local_time())
        try:
            os.utime(path)
            path.replace(self.snapshot)
        except OSError:
            if "source_version" in self.current or "removed_batch" in self.current:
                self.update(state="failed", error="The dataset was busy. Retry the operation.")
            else:
                self.update(state="review")
            raise ValueError("The dataset is in use. Wait a moment and retry.") from None
        self.published = new_totals
        self.live_cache = self.visible_cache = None
        self.update(state="published")
        if self.on_publish:
            self.on_publish()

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
            if not current.get("has_changes"):
                return []
            return db.execute("""SELECT channel, count(DISTINCT air_date),
                        count(*) FILTER (WHERE action='Add'), count(*) FILTER (WHERE action='Update'),
                        count(*) FILTER (WHERE action='Missing'),count(*) FILTER (WHERE action='Unmatched incoming'),
                        sum(coalesce(new_sec,0)-coalesce(old_sec,0)) FILTER (WHERE action IN ('Add','Update'))
                    FROM read_parquet(?) GROUP BY 1 ORDER BY 1""",
                    [str(self.sources / (current["id"]+".parquet"))]).fetchall()

    def tag_changes(self, job):
        if not job or job.get("state") != "review" or not job.get("retagged"):
            return []
        with duckdb.connect(config=DB_CONFIG) as db:
            return db.execute("""SELECT channel, before_inhouse, after_inhouse, count(*),
                                    sum(new_sec)::BIGINT, min(air_date), max(air_date)
                FROM read_parquet(?) WHERE action='Update' AND before_inhouse IS DISTINCT FROM after_inhouse
                GROUP BY 1,2,3 ORDER BY 4 DESC,1 LIMIT 5""",
                [str(self.sources / (job["id"]+".parquet"))]).fetchall()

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
                if job.get("updated") or job.get("removed"):
                    raise ValueError("Use Restore history to reverse a correction.")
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
                (self.sources / (job_id+".parquet")).unlink(missing_ok=True)
                job["has_changes"] = False
                job["retained_file"] = False
                self.persist()
            else:
                abort(400)
            if self.on_event:
                self.on_event(actor,"workbook_"+action,job["name"],detail=job["id"])

    def page(self):
        with self.lock:
            archived = request.args.get("archive")=="1"
            history = [job for job in self.jobs if bool(job.get("archived")) == archived]
            current = self.current
            busy = current and current["state"] in {"review","checking","publishing"}
            page = max(1,min(request.args.get("page",1,type=int),max(1,(len(history)+29)//30)))
            visible = self.visible_totals()
            references = list(self.reference_status())
            return render_template("uploads.html", csrf=session["csrf"], current=current,
                                   references=references,
                                   saved_reference=session.pop("saved_reference", None),
                                   jobs=history[(page-1)*30:page*30],page=page,total=len(history),
                                   busy=busy,archived=archived,latest=self.current["id"] if self.current else "",
                                   live=self.live_batches(),summary=self.review_rows(current),
                                   tags=self.tag_changes(current),
                                   backups=self.backups(),
                                   published=visible, excluded_rows=self.published["rows"]-visible["rows"], tab="uploads",
                                   message=session.pop("admin_feedback", ""))


class WorkbookTransfers:
    """Bounded, session-owned temporary files for the single Adex worker."""

    def __init__(self, uploads):
        self.uploads = uploads
        self.lock = Lock()
        self.pending = {}

    def discard(self, key):
        with self.lock:
            item = self.pending.pop(key, None)
            if item:
                item["timer"].cancel()
                item["stream"].close()

    def begin(self, owner, name, size, kind):
        if kind and kind not in REFERENCES:
            raise ValueError("Choose a valid reference type.")
        if kind and size > REFERENCE_LIMIT:
            raise ValueError("Choose a reference workbook up to 10 MB.")
        if not name.lower().endswith(".xlsx") or len(name) > 255 or not 0 < size <= LIMIT:
            raise ValueError("Choose one nonempty .xlsx workbook up to 100 MB.")
        with self.uploads.lock:
            job = self.uploads.current
            if job and job["state"] in {"checking", "review", "publishing"}:
                raise ValueError("Finish the current review before starting another upload.")
            versions = None if kind else reference_version(self.uploads.lookups)
        with self.lock:
            if len(self.pending) >= 4:
                raise ValueError("Too many uploads are in progress. Try again shortly.")
            key = uuid4().hex
            timer = Timer(30 * 60, self.discard, args=(key,))
            timer.daemon = True
            self.pending[key] = dict(owner=owner, name=name, size=size, received=0, timer=timer,
                                     kind=kind, versions=versions,
                                     stream=TemporaryFile(dir=self.uploads.root))
            timer.start()
        return dict(transfer=key, partSize=PART_SIZE)

    def transfer(self, op, actor):
        owner = (actor, session["csrf"])
        if op == "upload_begin":
            return self.begin(owner, request.form.get("name", ""), request.form.get("size", 0, type=int),
                              request.form.get("reference", ""))
        key = request.form.get("transfer", "")
        with self.lock:
            item = self.pending.get(key)
            if not item or item["owner"] != owner:
                raise ValueError("Upload expired or unavailable. Select the workbook again.")
            stream, received = item["stream"], item["received"]
            if op == "upload_part":
                part = request.files.get("part")
                data = part.stream.read(PART_SIZE + 1) if part else b""
                offset = request.form.get("offset", -1, type=int)
                if not 0 < len(data) <= PART_SIZE or offset < 0 or offset + len(data) > item["size"]:
                    raise ValueError("Invalid workbook part. Please restart the upload.")
                # A reply may be lost after the write. Accept an identical retry only.
                if offset != received:
                    if offset + len(data) == received:
                        stream.seek(offset)
                        if stream.read(len(data)) == data:
                            return dict(received=received)
                    raise ValueError("Workbook parts arrived out of order. Please restart the upload.")
                stream.seek(received)
                if stream.write(data) != len(data):
                    raise OSError("Short workbook write")
                item["received"] += len(data)
                return dict(received=item["received"])
            if op == "upload_finish" and received != item["size"]:
                raise ValueError("The workbook is incomplete. Please retry the upload.")
            if op == "upload_finish" and item["kind"]:
                try:
                    review = review_reference(self.uploads.lookups, item["kind"], stream)
                except Exception:
                    self.pending.pop(key)
                    item["timer"].cancel()
                    stream.close()
                    raise
                item["review"] = review
                return dict(reference=review["name"], summary=review["summary"],
                            conflicts=review["conflicts"], replacing=bool(review["previous"]))
            if op == "upload_apply" and "review" not in item:
                raise ValueError("Check a reference workbook before saving it.")
            self.pending.pop(key)
            item["timer"].cancel()
        with stream:
            if op == "upload_cancel":
                return dict(cancelled=True)
            if op == "upload_apply":
                self.uploads.apply_reference(stream, item["review"], actor)
                session["saved_reference"] = item["review"]["name"]
                return dict(review=url_for("admin"))
            stream.seek(0)
            self.uploads.start(FileStorage(stream, filename=item["name"]), actor, item["versions"])
        return dict(review=url_for("admin"))


def register(app, uploads, auth):
    app.config["WORKBOOK_ADMIN"] = uploads
    transfers = WorkbookTransfers(uploads)

    def require_workbook_access():
        if g.user["role"] != "admin":
            abort(403)

    @app.get("/admin/workbooks/<job_id>/file")
    @auth.require_login
    def workbook_file(job_id):
        require_workbook_access()
        with uploads.lock:
            try:
                job = uploads.find_job(job_id)
                path = uploads.source_file(job)
            except ValueError:
                abort(404)
            uploads.on_event(g.user["username"],"workbook_download",job["name"],detail=job_id)
            return send_file(path,as_attachment=True,download_name=job["name"])

    @app.get("/admin/workbooks/<job_id>/changes")
    @auth.require_login
    def workbook_changes(job_id):
        require_workbook_access()
        with uploads.lock:
            try:
                job = uploads.find_job(job_id)
            except ValueError:
                abort(404)
            path = uploads.sources / (job_id+".parquet")
            if not job.get("has_changes") or not path.exists():
                abort(404)
        with duckdb.connect(config=DB_CONFIG) as db:
            stream = change_book(db, path)
        uploads.on_event(g.user["username"], "workbook_changes", job["name"], detail=job_id)
        return send_file(stream, as_attachment=True, download_name="Adex-changes-"+job_id[:8]+".xlsx",
                         mimetype="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet")

    @app.post("/admin/workbooks")
    @auth.require_login
    def workbook_action():
        require_workbook_access()
        op = request.form.get("operation")
        transfer = op in {"upload_begin", "upload_part", "upload_finish", "upload_cancel", "upload_apply"}
        try:
            if transfer:
                return jsonify(transfers.transfer(op, g.user["username"]))
            if op == "restore":
                uploads.restore(request.form.get("version",""),g.user["username"],request.form.get("id"))
            elif op == "upload":
                uploads.start(request.files.get("workbook"), g.user["username"])
            elif op in {"archive","unarchive","unpublish","delete_file"}:
                uploads.manage_file(request.form.get("id"),op,g.user["username"],request.form.get("latest"))
                session["admin_feedback"] = {"archive":"Moved to archive.","unarchive":"Returned to upload history.",
                    "unpublish":"Publication withdrawn. Other uploads are unchanged.",
                    "delete_file":"Original workbook deleted. Published data is unchanged."}[op]
            else:
                uploads.finish(request.form.get("id"), op, g.user["username"],
                               confirmed=request.form.get("complete")=="yes")
        except (ValueError,OSError) as exc:
            message = str(exc) if isinstance(exc,ValueError) else "Storage unavailable. Check disk space and retry."
            uploads.on_event(g.user["username"],"workbook_action",op or "unknown","rejected",message)
            if transfer:
                return jsonify(error=message), 400 if isinstance(exc, ValueError) else 507
            session["admin_feedback"] = message
        return redirect(url_for("admin"), code=303)

    @app.get("/admin/workbooks/status")
    @auth.require_login
    def workbook_status():
        require_workbook_access()
        with uploads.lock:
            job = uploads.current or {}
            return jsonify(state=job.get("state"), processed=job.get("processed", 0))
