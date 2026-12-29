"""Read the daily Dashboard Data export, preserving the actual broadcast date."""
import calendar
import csv
from collections import Counter
from datetime import date, datetime
from math import isfinite
from pathlib import Path
from tempfile import TemporaryDirectory
from zipfile import ZipFile, BadZipFile

import duckdb
from openpyxl import load_workbook

from preview_8850.import_data import FIELDS, WORKBOOK_HEADERS, enrich_snapshot

# The source calls its channel/advertiser key "Concatnate".
COLUMNS = dict(zip(WORKBOOK_HEADERS, FIELDS))
COLUMNS.update({"concatnate": "con", "channel language": "language", "date": "air_date",
                "year&week": "year_week", "state/city": "state_city"})
EXTRA = ("air_date", "year_week", "state_city")
REQUIRED = set(FIELDS).difference({"fy", "quarter", "genre_new"}) | set(EXTRA)


def read_daily(path, staged, progress):
    try:
        with ZipFile(path) as archive:
            if sum(f.file_size for f in archive.infolist()) > 2 * 1024**3:
                raise ValueError("The expanded workbook exceeds 2 GiB. Split it into smaller exports.")
            if any(f.filename.lower().endswith("vbaproject.bin") for f in archive.infolist()):
                raise ValueError("Upload an Excel workbook without macros.")
    except BadZipFile:
        raise ValueError("This file is not a readable .xlsx workbook.") from None

    book = load_workbook(path, read_only=True, data_only=True, keep_links=False)
    try:
        sheets = [ws for ws in book if ws.title.strip().casefold() != "info"]
        if len(sheets) != 1:
            raise ValueError("Use one daily data sheet and an optional Info sheet.")
        sheet = sheets[0]
        sheet.reset_dimensions()
        rows = sheet.iter_rows(values_only=True)
        header = [COLUMNS.get(str(v).strip().casefold()) for v in next(rows, ())]
        if len(header) > 150 or any(n > 1 for k, n in Counter(header).items() if k):
            raise ValueError("Check for duplicate headers or too many columns.")
        missing = REQUIRED.difference(header)
        if missing:
            raise ValueError("Missing columns – " + ", ".join(sorted(missing)))
        columns = [(i, k) for i, k in enumerate(header) if k]
        count, seconds = 0, 0
        with staged.open("w", encoding="utf-8", newline="") as out:
            writer = csv.writer(out)
            writer.writerow(["sheet", *FIELDS, *EXTRA])
            for line, row in enumerate(rows, 2):
                if not any(v is not None for v in row):
                    continue
                data = {k: row[i] for i, k in columns if i < len(row)}
                day = data.get("air_date")
                if isinstance(day, datetime):
                    day = day.date()
                if isinstance(day, str):
                    try:
                        day = date.fromisoformat(day.strip())
                    except ValueError:
                        pass
                if not isinstance(day, date):
                    raise ValueError(f"Row {line} needs an Excel date or YYYY-MM-DD in Date.")
                month = day.strftime("%B %Y")
                supplied = data.get("month_year")
                if isinstance(supplied, date):
                    supplied = supplied.strftime("%B %Y")
                if str(supplied).strip().casefold() != month.casefold():
                    raise ValueError(f"Row {line} has inconsistent Date and Month/Year values.")
                channel = str(data.get("channel") or "").strip()
                if not channel or channel.casefold() in {"#n/a", "#ref!", "#value!"}:
                    raise ValueError(f"Row {line} has no valid channel.")
                try:
                    duration = float(data.get("length_seconds"))
                    if not isfinite(duration) or duration < 0 or not duration.is_integer():
                        raise ValueError
                except (ValueError, TypeError):
                    raise ValueError(f"Row {line} needs a nonnegative whole Length (sec).") from None
                data.update(month_year=month, air_date=day.isoformat(), length_seconds=int(duration), channel=channel)
                writer.writerow([day.strftime("CY %y"), *(data.get(k) for k in FIELDS + EXTRA)])
                seconds += int(duration)
                count += 1
                if count % 5000 == 0:
                    progress(count)
                if count > 1048575:
                    raise ValueError("The worksheet exceeds the Excel row limit.")
        if not count:
            raise ValueError("There are no data rows to import.")
        return count, seconds
    finally:
        book.close()


def validate(path: Path, target: Path, progress):
    # Never write intermediates beside a shared source file.
    with TemporaryDirectory(dir=target.parent, prefix="adex-validation-") as folder:
        staged = Path(folder) / "rows.csv"
        # An early validation error can leave a streaming worksheet iterator
        # alive in the traceback. Close the underlying Windows handle here.
        with path.open("rb") as stream:
            expected = read_daily(stream, staged, progress)
        progress(expected[0])
        with duckdb.connect(config={"threads": 2, "memory_limit": "1GB"}) as db:
            conflicts = enrich_snapshot(db, staged, target, daily=True)
            stats = db.execute("""
                SELECT count(*), sum(airtime), count(distinct channel), min(air_date), max(air_date),
                       count(distinct air_date), count(distinct report_month)
                FROM read_parquet(?)
            """, [str(target)]).fetchone()
            if stats[:2] != expected:
                raise ValueError("FCT or row count changed during lookup mapping. Check the reference files.")
            first, last = map(date.fromisoformat, stats[3:5])
            periods = db.execute("""
                SELECT report_month, count(distinct air_date) FROM read_parquet(?)
                GROUP BY 1 ORDER BY 1
            """, [str(target)]).fetchall()
            partial = [m.strftime("%b %Y") for m, n in periods if n < calendar.monthrange(m.year, m.month)[1]]
            return dict(rows=expected[0], seconds=expected[1], channels=stats[2],
                        start=first.isoformat(), end=last.isoformat(), days=stats[5],
                        months=stats[6], partial=partial, gaps=(last-first).days+1-stats[5],
                        conflicts=conflicts)
