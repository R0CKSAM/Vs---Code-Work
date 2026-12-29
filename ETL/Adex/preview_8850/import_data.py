"""Load the Adex workbook into an atomic, read-only dashboard snapshot."""

import argparse
from contextlib import closing
import csv
from html import unescape
from pathlib import Path
import sqlite3
from tempfile import TemporaryDirectory
from time import sleep
from zipfile import ZipFile

import duckdb
from openpyxl import load_workbook
from openpyxl.reader.strings import read_string_table

from profile_workbook import CELL, VALUE
from preview_8850.reference_workbooks import load_lookups

ROOT = Path(__file__).resolve().parent.parent
WORKBOOK = ROOT / "All Channels Raw 2024, 2025 & 2026.xlsx"
SNAPSHOT = ROOT / "instance" / "preview" / "adex.parquet"
LOOKUP_DIMENSIONS = {"barc_language": "BARC language", "barc_region": "BARC state / region"}
FIELDS = (
    "month_year", "fy", "quarter", "channel", "network", "genre", "genre_new",
    "language", "sector", "category", "brand", "advertiser", "advertiser_group",
    "description", "promo_category", "promo_network", "notes", "length_seconds",
    "con", "inhouse", "zone", "client_type", "master_agency", "sister_agency",
)
LABELS = (
    "Month / Year", "Financial year", "Quarter", "Channel", "Network", "Genre",
    "Genre New", "Channel language", "Sector", "Category", "Brand", "Advertiser",
    "Advertiser group", "Description", "Promo category", "Promo network", "Notes",
    "Length (sec)", "Channel / advertiser key", "Inhouse", "Zone", "Client type",
    "Master agency", "Sister agency",
)
WORKBOOK_HEADERS = (
    "month/year", "fy", "quarter", "channel", "network", "genre", "genre new",
    "language", "sector", "category", "brand", "advertiser", "advertiser group",
    "description", "promo category", "promo network", "notes", "length (sec)",
    "con", "inhouse", "zone", "corporate/sme/retail/govt", "master agency", "sister agency",
)


def validate_headers(sheet):
    headers = tuple(str(value or "").strip().casefold() for value in next(sheet.values))
    if len(headers) == len(WORKBOOK_HEADERS) and headers[7] == "channel language":
        headers = (*headers[:7], "language", *headers[8:])
    if headers != WORKBOOK_HEADERS:
        raise ValueError(f"Unexpected column order or headers in {sheet.title}. Import stopped before publishing.")


def copy_sheet(archive, sheet, strings, writer):
    validate_headers(sheet)
    carry = b""
    last_row = 1
    count = 0
    row = [""] * len(FIELDS)
    with archive.open(sheet._worksheet_path) as stream:
        while chunk := stream.read(8 * 1024 * 1024):
            block = carry + chunk
            end = block.rfind(b"</row>")
            if end < 0:
                carry = block
                continue
            data, carry = block[:end + 6], block[end + 6:]
            cells = CELL.findall(data)
            if len(cells) != data.count(b"<c "):
                raise ValueError(f"Unsupported cell layout in {sheet.title}")
            for column, identifier, attributes, body in cells:
                row_number = int(identifier)
                if row_number == 1:
                    continue
                if row_number != last_row:
                    if last_row != 1:
                        writer.writerow([sheet.title, *row])
                        count += 1
                    if row_number != last_row + 1:
                        raise ValueError(f"Unexpected row gap in {sheet.title} at {row_number}")
                    last_row = row_number
                    row = [""] * len(FIELDS)
                value = VALUE.search(body)
                if b' t="inlineStr"' in attributes or (value is None and b"<f" in body):
                    raise ValueError(f"Unsupported or uncached cell in {sheet.title} at {row_number}")
                if value and value[1]:
                    row[column[0] - ord("A")] = (
                        strings[int(value[1])] if b' t="s"' in attributes else unescape(value[1].decode())
                    )
    if last_row > 1:
        writer.writerow([sheet.title, *row])
        count += 1
    if count != sheet.max_row - 1 or b"<row " in carry:
        raise ValueError(f"Row count mismatch in {sheet.title}")
    print(f"{sheet.title}: {count:,} data rows staged", flush=True)
    return count


def copy_inline_sheet(sheet, writer):
    validate_headers(sheet)
    count = 0
    for values in sheet.iter_rows(min_row=2, values_only=True):
        writer.writerow([sheet.title, *values])
        count += 1
    if count != sheet.max_row - 1:
        raise ValueError(f"Row count mismatch in {sheet.title}")
    print(f"{sheet.title}: {count:,} data rows staged", flush=True)
    return count


def enrich_snapshot(db, staged, partial, *, daily=False, lookup_folder=None):
    """Use the same channel and advertiser lookups for both workbook layouts."""
    conflicts = load_lookups(db, lookup_folder or Path(partial).parent / "lookups")
    # Identify daily spots before lookup overrides, which may change between exports.
    identity = ", sha256(to_json(source)) AS source_key" if daily else ""
    db.sql(f"""
        SELECT source.* REPLACE (
                   coalesce(advertiser_lookup.zone, source.zone) AS zone,
                   coalesce(advertiser_lookup.client_type, source.client_type) AS client_type,
                   coalesce(advertiser_lookup.master_agency, source.master_agency) AS master_agency,
                   coalesce(advertiser_lookup.sister_agency, source.sister_agency) AS sister_agency,
                   coalesce(inhouse_lookup.inhouse, source.inhouse) AS inhouse,
                   coalesce(barc_lookup.network, source.network) AS network,
                   coalesce(barc_lookup.language, source.language) AS language,
                   coalesce(barc_lookup.genre, source.genre) AS genre
               ), strptime(source.month_year, '%B %Y')::DATE AS report_month,
               CAST(source.length_seconds AS DOUBLE) AS airtime,
               barc_lookup.barc_language, barc_lookup.barc_region {identity}
        FROM read_csv(?, header=true, all_varchar=true, delim=',', quote='"', escape='"') AS source
        LEFT JOIN advertiser_lookup ON advertiser_lookup.lookup_key = adex_lookup_key(source.advertiser)
        LEFT JOIN inhouse_lookup ON inhouse_lookup.lookup_key = adex_lookup_key(source.con)
        LEFT JOIN barc_lookup ON barc_lookup.lookup_key = adex_lookup_key(source.channel)
    """, params=[str(staged)]).write_parquet(str(partial), compression="zstd")
    return conflicts


def _build_snapshot(source, target):
    target.parent.mkdir(parents=True, exist_ok=True)
    original = source.stat()
    book = load_workbook(source, read_only=True, data_only=True, keep_links=False)
    try:
        with TemporaryDirectory(prefix="adex-", dir=target.parent) as directory:
            directory = Path(directory)
            staged = directory / "source.csv"
            partial = directory / "adex.parquet"
            with ZipFile(source) as archive:
                with staged.open("w", newline="", encoding="utf-8") as handle:
                    writer = csv.writer(handle)
                    writer.writerow(["sheet", *FIELDS])
                    if "xl/sharedStrings.xml" in archive.namelist():
                        with archive.open("xl/sharedStrings.xml") as shared:
                            strings = read_string_table(shared)
                        expected = sum(copy_sheet(archive, sheet, strings, writer) for sheet in book)
                    else:
                        expected = sum(copy_inline_sheet(sheet, writer) for sheet in book)
            final = source.stat()
            if (original.st_size, original.st_mtime_ns) != (final.st_size, final.st_mtime_ns):
                raise RuntimeError("Workbook changed during import.")
            with duckdb.connect(config={"threads": 2, "memory_limit": "1GB"}) as db:
                enrich_snapshot(db, staged, partial, lookup_folder=target.parent / "lookups")
                actual, invalid = db.execute("""
                    SELECT count(*), count(*) FILTER (WHERE airtime IS NULL OR NOT isfinite(airtime) OR airtime < 0)
                    FROM read_parquet(?)
                """, [str(partial)]).fetchone()
            if actual != expected:
                raise RuntimeError(f"Snapshot row count mismatch: {actual:,} vs {expected:,}")
            if not actual:
                raise ValueError("Workbook has no data rows. Import stopped before publishing.")
            if invalid:
                raise ValueError(f"{invalid:,} rows have invalid airtime. Import stopped before publishing.")
            for attempt in range(20):
                try:
                    partial.replace(target)
                    break
                except PermissionError:
                    if attempt == 19:
                        raise
                    sleep(.25)
            print(f"Published {actual:,} rows to {target}", flush=True)
    finally:
        book.close()


def build_snapshot(source=WORKBOOK, target=SNAPSHOT):
    source = Path(source).resolve(strict=True)
    target = Path(target).resolve()
    target.parent.mkdir(parents=True, exist_ok=True)
    lock = target.with_suffix(".import-lock.sqlite3")
    with closing(sqlite3.connect(lock, timeout=0)) as db, db:
        try:
            db.execute("BEGIN IMMEDIATE")
        except sqlite3.OperationalError as error:
            if error.sqlite_errorcode == sqlite3.SQLITE_BUSY:
                raise RuntimeError("A workbook refresh is already running for this snapshot.") from error
            raise
        _build_snapshot(source, target)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--source", type=Path, default=WORKBOOK)
    parser.add_argument("--output", type=Path, default=SNAPSHOT)
    args = parser.parse_args()
    build_snapshot(args.source, args.output)
