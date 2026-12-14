"""Load the Adex workbook into an atomic, read-only dashboard snapshot."""

import csv
from pathlib import Path
from tempfile import TemporaryDirectory
from zipfile import ZipFile

import duckdb
from openpyxl import load_workbook
from openpyxl.reader.strings import read_string_table

from profile_workbook import CELL, VALUE

ROOT = Path(__file__).resolve().parent
WORKBOOK = ROOT / "All Channels Raw 2024, 2025 & 2026.xlsx"
SNAPSHOT = ROOT / "instance" / "adex.parquet"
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
                        strings[int(value[1])] if b' t="s"' in attributes else value[1].decode()
                    )
    if last_row > 1:
        writer.writerow([sheet.title, *row])
        count += 1
    if count != sheet.max_row - 1 or b"<row " in carry:
        raise ValueError(f"Row count mismatch in {sheet.title}")
    print(f"{sheet.title}: {count:,} data rows staged", flush=True)
    return count


def build_snapshot(source=WORKBOOK, target=SNAPSHOT):
    target.parent.mkdir(parents=True, exist_ok=True)
    original = source.stat()
    book = load_workbook(source, read_only=True, data_only=True, keep_links=False)
    try:
        with TemporaryDirectory(prefix="adex-", dir=target.parent) as directory:
            directory = Path(directory)
            staged = directory / "source.csv"
            partial = directory / "adex.parquet"
            with ZipFile(source) as archive, archive.open("xl/sharedStrings.xml") as shared:
                strings = read_string_table(shared)
                with staged.open("w", newline="", encoding="utf-8") as handle:
                    writer = csv.writer(handle)
                    writer.writerow(["sheet", *FIELDS])
                    expected = sum(copy_sheet(archive, sheet, strings, writer) for sheet in book)
            final = source.stat()
            if (original.st_size, original.st_mtime_ns) != (final.st_size, final.st_mtime_ns):
                raise RuntimeError("Workbook changed during import.")
            with duckdb.connect(config={"threads": 2, "memory_limit": "1GB"}) as db:
                db.sql("""
                    SELECT *, strptime(month_year, '%B %Y')::DATE AS report_month,
                           CAST(length_seconds AS DOUBLE) AS airtime
                    FROM read_csv(?, header=true, all_varchar=true, delim=',', quote='"', escape='"')
                """, params=[str(staged)]).write_parquet(str(partial), compression="zstd")
                actual, invalid = db.execute("""
                    SELECT count(*), count(*) FILTER (WHERE airtime IS NULL OR NOT isfinite(airtime) OR airtime < 0)
                    FROM read_parquet(?)
                """, [str(partial)]).fetchone()
            if actual != expected:
                raise RuntimeError(f"Snapshot row count mismatch: {actual:,} vs {expected:,}")
            if invalid:
                raise ValueError(f"{invalid:,} rows have invalid airtime. Import stopped before publishing.")
            partial.replace(target)
            print(f"Published {actual:,} rows to {target}", flush=True)
    finally:
        book.close()


if __name__ == "__main__":
    build_snapshot()
