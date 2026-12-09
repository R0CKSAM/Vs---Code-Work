"""Merge the Data sheets of NFCT masters into one deduplicated file."""

import argparse
from collections import Counter
from concurrent.futures import ProcessPoolExecutor
import csv
from pathlib import Path
import re
import shutil
from tempfile import TemporaryDirectory
from time import perf_counter
from uuid import uuid4
import xml.etree.ElementTree as ET
import zipfile


DEFAULT_FOLDER = Path(r"Z:\NFCT")
HEADERS = (
    "DATE", "Month", "Channel", "START TIME", "END TIME", "DURATION",
    "PRODUCT", "Raw TYPE", "THEME", "Channels", "Hour", "Half an Hour",
    "Type", "Advertiser", "Duration in Seconds", "Number", "Inhouse", "", "Zone",
)
COLUMNS = tuple("abcdefghijklmnopqrs")
row_pattern = re.compile(rb'<row\b[^>]*?\br="(\d+)"[^>]*?(?:/>|>(.*?)</row>)', re.S)
cell_pattern = re.compile(rb'<c\s+r="([A-S])\d+"([^>]*?)(?:/>|>(.*?)</c>)', re.S)
main_ns = "{http://schemas.openxmlformats.org/spreadsheetml/2006/main}"

def xml_text(value):
    return (value.replace(b'&lt;', b'<').replace(b'&gt;', b'>').replace(b'&quot;', b'"')
            .replace(b'&apos;', b"'").replace(b'&#10;', b'\n').replace(b'&#13;', b'\r')
            .replace(b'&#9;', b'\t').replace(b'&amp;', b'&').decode('utf-8'))

def text_value(el, ns=main_ns):
    return ''.join(t.text or '' for t in el.iter(ns+'t'))

def sheet_rows(z, sheet_path):
    strings = [text_value(si) for si in ET.fromstring(z.read('xl/sharedStrings.xml'))] if 'xl/sharedStrings.xml' in z.namelist() else []
    remainder = b''
    with z.open(sheet_path) as sheet:
        while chunk := sheet.read(4 * 1024 * 1024):
            block = remainder + chunk
            last_row_end = block.rfind(b'</row>')
            if last_row_end < 0:
                remainder = block
                continue
            split = last_row_end + 6
            remainder = block[split:]
            payload_block = block[:split]
            rows = row_pattern.findall(payload_block)
            if payload_block.count(b'<row ') != len(rows):
                raise ValueError('Unexpected worksheet row structure')
            for row_id, payload in rows:
                row_id = int(row_id)
                if row_id < 4:
                    continue
                values = [''] * 19
                matches = cell_pattern.findall(payload)
                if payload.count(b'<c ') != len(matches):
                    raise RuntimeError(f'Unexpected columns in row {row_id}')
                for col, attrs, cell in matches:
                    start = cell.find(b'<v>')
                    if start >= 0:
                        value = cell[start+3:cell.index(b'</v>', start)]
                        decoded = strings[int(value)] if b' t="s"' in attrs else xml_text(value)
                    elif b' t="inlineStr"' in attrs:
                        decoded = text_value(ET.fromstring(b'<c>' + cell + b'</c>'), '')
                    else:
                        decoded = ''
                    values[col[0] - ord('A')] = decoded
                yield row_id, values

def export_source(source, rank, output):
    metadata = source.stat()
    counts = Counter()
    with zipfile.ZipFile(source) as workbook, output.open("w", newline="", encoding="utf-8") as handle:
        rel_ns = "{http://schemas.openxmlformats.org/officeDocument/2006/relationships}"
        sheet = next((sheet for sheet in ET.fromstring(workbook.read("xl/workbook.xml")).iter(main_ns + "sheet")
                      if sheet.attrib.get("name") == "Data"), None)
        if sheet is None:
            raise ValueError(f"Missing Data sheet in {source.name}")
        sheet_id = sheet.attrib[rel_ns + "id"]
        relationship = next(rel for rel in ET.fromstring(workbook.read("xl/_rels/workbook.xml.rels"))
                            if rel.attrib["Id"] == sheet_id)
        target = relationship.attrib["Target"]
        sheet_path = target.lstrip("/") if target.startswith("/") else f"xl/{target}"
        writer = csv.writer(handle)
        writer.writerow(["src", "rn", *COLUMNS])
        for row_id, values in sheet_rows(workbook, sheet_path):
            if row_id == 4:
                if tuple(values) != HEADERS:
                    raise ValueError(f"Unexpected NFCT headers in {source.name}: {values}")
                counts["header"] += 1
            elif any(values[index].strip() for index in (0, 2, 3, 4, 6)) and tuple(values) != HEADERS:
                writer.writerow([rank, row_id, *values])
                counts["rows"] += 1
        if counts["header"] != 1:
            raise ValueError(f"Missing NFCT headers in {source.name}")
    current = source.stat()
    if (metadata.st_size, metadata.st_mtime_ns) != (current.st_size, current.st_mtime_ns):
        raise RuntimeError(f"Source changed during the read: {source.name}")
    return counts["rows"]


CLOCK_SQL = """
    coalesce(try_cast(trim({field}) AS TIME), try_cast(printf('%02d:%02d:%02d',
        (try_cast(trim({field}) AS DOUBLE)*86400)::BIGINT//3600,
        (try_cast(trim({field}) AS DOUBLE)*86400)::BIGINT//60%60,
        (try_cast(trim({field}) AS DOUBLE)*86400)::BIGINT%60) AS TIME))
"""
AIRING_KEY = ", ".join([
    "coalesce(day::VARCHAR, trim(a), '')",
    "upper(coalesce(trim(c), ''))",
    "coalesce(start_at::VARCHAR, trim(d), '')",
    "coalesce(end_at::VARCHAR, trim(e), '')",
    *(f"upper(coalesce(trim({column}), ''))" for column in ("g", "h", "i", "r", "s")),
])
ORDER = "day NULLS LAST, upper(trim(c)), start_at NULLS LAST, end_at NULLS LAST, src, rn"


def merge(connection, staged):
    connection.execute(f"""
        CREATE TABLE combined AS
        WITH source AS (
            SELECT *, coalesce(try_strptime(trim(a), ['%d/%m/%Y','%d-%m-%Y','%Y-%m-%d'])::DATE,
                      DATE '1899-12-30' + try_cast(try_cast(trim(a) AS DOUBLE) AS INTEGER)) AS day,
                   {CLOCK_SQL.format(field="d")} AS start_at,
                   {CLOCK_SQL.format(field="e")} AS end_at
            FROM read_csv(?, all_varchar=true, header=true, nullstr='')
        )
        SELECT *, abs(try_cast(o AS DOUBLE) - ((date_diff('second', start_at, end_at)+86400)%86400))
                  AS duration_difference
        FROM source
        QUALIFY row_number() OVER (
            PARTITION BY {AIRING_KEY}
            ORDER BY CASE WHEN duration_difference < 0.01 THEN 0 ELSE 1 END,
                     (n IS NOT NULL AND trim(n) NOT IN ('', '#N/A')) DESC,
                     src::INTEGER DESC, rn::INTEGER
        ) = 1
        """, [staged])
    return connection.execute("""
        SELECT count(*), min(day), max(day), count(*) FILTER (WHERE duration_difference >= 0.01),
               count(*) FILTER (WHERE duration_difference IS NULL)
        FROM combined
        """).fetchone()


def write_csv(connection, destination, expected):
    names = [name or "Column R" for name in HEADERS]
    fields = ", ".join(f'{column} AS "{name}"' for column, name in zip(COLUMNS, names))
    written = connection.execute(
        f"COPY (SELECT {fields} FROM combined ORDER BY {ORDER}) TO ? (FORMAT CSV, HEADER TRUE)",
        [str(destination)],
    ).fetchone()[0]
    if written != expected:
        raise RuntimeError(f"CSV row count mismatch: {written:,} versus {expected:,}")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--folder", type=Path, default=DEFAULT_FOLDER, help="Folder containing Non FCT Master*.xlsx")
    parser.add_argument("--output", type=Path, help="Output CSV. Defaults to NFCT_Combined_Deduplicated.csv in the source folder.")
    parser.add_argument("--workers", type=int, default=2, help="Parallel workbook readers and DuckDB threads (default: 2).")
    args = parser.parse_args()
    if args.workers < 1:
        parser.error("--workers must be at least 1")
    output = args.output or args.folder / "NFCT_Combined_Deduplicated.csv"
    if output.suffix.lower() != ".csv":
        parser.error("--output must end in .csv")
    if output.exists():
        parser.error(f"Output already exists: {output}. Choose a new --output filename.")
    sources = sorted(
        args.folder.glob("Non FCT Master*.xlsx"),
        key=lambda path: (path.stat().st_mtime_ns, path.name.casefold()),
    )
    if not sources:
        parser.error(f"No Non FCT Master workbooks in {args.folder}")

    import duckdb

    started = perf_counter()
    partial = output.with_name(f".{output.stem}.{uuid4().hex}.partial")
    try:
        with TemporaryDirectory(prefix="nfct_merge_") as scratch_dir:
            scratch = Path(scratch_dir)
            staged = [scratch / f"source_{index}.csv" for index in range(len(sources))]
            total = 0
            with ProcessPoolExecutor(max_workers=min(args.workers,len(sources))) as pool:
                jobs = [pool.submit(export_source, source, rank, target)
                        for rank, (source, target) in enumerate(zip(sources, staged), 1)]
                for source, job in zip(sources, jobs):
                    rows = job.result()
                    total += rows
                    print(f"{source.name}: {rows:,} input rows", flush=True)
            with duckdb.connect(str(scratch / "work.duckdb")) as connection:
                connection.execute(f"SET threads={args.workers}; SET memory_limit='1800MB'")
                kept, first, last, mismatches, uncheckable = merge(connection, [str(path) for path in staged])
                if not 0 < kept <= total:
                    raise RuntimeError(f"Unexpected merge row count: {kept:,} from {total:,}")
                write_csv(connection, partial, kept)
            partial.rename(output)
    finally:
        partial.unlink(missing_ok=True)
    print(f"{kept:,} rows kept, {total-kept:,} duplicates removed, {first} to {last}.")
    print(f"Source durations: {mismatches:,} timestamp mismatches and {uncheckable:,} uncheckable rows.")
    print(f"Completed in {perf_counter()-started:.1f}s: {output}")


if __name__ == "__main__":
    main()
