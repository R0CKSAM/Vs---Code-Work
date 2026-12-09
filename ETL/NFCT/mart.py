"""Refresh the NFCT analytics database from a deduplicated Excel or CSV export."""

import argparse
import csv
from functools import lru_cache
from html import unescape
from pathlib import Path
import re
import tempfile
from unicodedata import normalize
from uuid import uuid4
import xml.etree.ElementTree as ET
import zipfile

import duckdb


ROOT = Path(__file__).resolve().parent
DB_PATH = ROOT / "data" / "nfct.duckdb"
DEFAULT_SOURCE = Path.home() / "Downloads" / "NFCT_Combined_Deduplicated.xlsx"
NAMESPACE = "{http://schemas.openxmlformats.org/spreadsheetml/2006/main}"
REL_ID = "{http://schemas.openxmlformats.org/officeDocument/2006/relationships}id"
HEADERS = ("DATE", "Month", "Channel", "START TIME", "END TIME", "DURATION",
           "PRODUCT", "Raw TYPE", "THEME", "Channels", "Hour", "Half an Hour",
           "Type", "Advertiser", "Duration in Seconds", "Number", "Inhouse", "", "Zone")
COLUMNS = ("day_text", "source_month", "raw_channel", "start_text", "end_text", "source_duration",
           "product", "raw_type", "theme", "display_channel", "source_hour", "source_half_hour",
           "placement_type", "advertiser", "source_seconds", "source_number", "inhouse", "column_r", "zone")
ROW = re.compile(rb'<row\b[^>]*\br="(\d+)"[^>]*?(?:/>|>(.*?)</row>)', re.S)
CELL = re.compile(rb'<c r="([A-S])\d+"([^>]*?)(?:/>|>(.*?)</c>)', re.S)
TEXT = re.compile(rb'<t(?:\s[^>]*)?>(.*?)</t>', re.S)
VALUE = re.compile(rb'<v>(.*?)</v>', re.S)
ESCAPE = re.compile(r"_x([a-fA-F0-9]{4})_")
CSV_NAMES = {h.casefold(): i for i, h in enumerate(HEADERS) if h}
CSV_NAMES.update({"": 17, "column r": 17})
CHANNELS = {
    "aaj tak": "Aaj Tak", "abp news": "ABP News", "india tv": "India TV",
    "news18 india": "News18 India", "republic bharat": "Republic Bharat",
    "tv9 bharatvarsh": "TV9 Bharatvarsh", "z news": "Zee News", "zee news": "Zee News",
    "cn aaj tak": "CN AAJ TAK", "cn india tv": "CN INDIA TV",
}


@lru_cache(maxsize=140_000)
def clean(value):
    return " ".join(normalize("NFKC", value).split())


@lru_cache(maxsize=140_000)
def xml_text(raw):
    return ESCAPE.sub(lambda match: chr(int(match[1], 16)), unescape(raw.decode("utf-8")))


def worksheet_rows(book, path, strings):
    tail = b""
    with book.open(path) as sheet:
        while chunk := sheet.read(8 * 1024 * 1024):
            block = tail + chunk
            end = block.rfind(b"</row>") + 6
            if end < 6:
                tail = block
                continue
            tail = block[end:]
            for number, payload in ROW.findall(block[:end]):
                cells = [""] * len(COLUMNS)
                matches = CELL.findall(payload)
                if len(matches) != payload.count(b"<c "):
                    raise ValueError(f"Unsupported worksheet columns in {path}, row {number.decode()}")
                for column, attrs, content in matches:
                    if b' t="inlineStr"' in attrs:
                        value = "".join(xml_text(t) for t in TEXT.findall(content))
                    elif match := VALUE.search(content):
                        raw = match[1]
                        value = strings[int(raw)] if b' t="s"' in attrs else xml_text(raw)
                    else:
                        value = ""
                    cells[column[0] - ord("A")] = value
                yield int(number), cells


def from_excel(source):
    with zipfile.ZipFile(source) as book:
        strings = []
        if "xl/sharedStrings.xml" in book.namelist():
            for item in ET.fromstring(book.read("xl/sharedStrings.xml")):
                strings.append("".join(node.text or "" for node in item.iter(NAMESPACE + "t")))
        rels = {rel.get("Id"): rel.get("Target") for rel in ET.fromstring(book.read("xl/_rels/workbook.xml.rels"))}
        sheets = [sheet for sheet in ET.fromstring(book.read("xl/workbook.xml")).iter(NAMESPACE + "sheet")
                  if re.fullmatch(r"Data(?: \d+)?", sheet.get("name", ""), re.I)]
        if not sheets:
            raise ValueError("The workbook must contain NFCT Data tabs.")
        for sheet in sheets:
            target = rels[sheet.get(REL_ID)]
            target = target.lstrip("/") if target.startswith("/") else f"xl/{target}"
            header = False
            for row_id, row in worksheet_rows(book, target, strings):
                if not header:
                    header = tuple(map(clean, row)) == HEADERS
                    if row_id >= 4 and not header:
                        raise ValueError(f"No matching NFCT header in {sheet.get('name')}")
                    continue
                if row[0].strip():
                    yield row
                elif any(row[i].strip() for i in (2, 6, 13)):
                    raise ValueError(f"NFCT row {row_id} is missing DATE in {sheet.get('name')}")
            if not header:
                raise ValueError(f"No matching NFCT header in {sheet.get('name')}")


def from_csv(source):
    with source.open(encoding="utf-8-sig", newline="") as handle:
        rows = csv.reader(handle)
        headers = next(rows, [])
        mapping = [CSV_NAMES.get(clean(col).casefold()) for col in headers]
        if set(range(19)) - {17} - set(mapping) or len(set(mapping)) != len(mapping):
            raise ValueError("The CSV is missing NFCT columns or has duplicate headers.")
        for row in rows:
            if len(row) != len(headers):
                raise ValueError(f"CSV row {rows.line_num} has an unexpected column count.")
            values = [""] * len(COLUMNS)
            for index, value in zip(mapping, row):
                if index is not None:
                    values[index] = value
            yield values


def stage(source, target):
    load = {".xlsx": from_excel, ".csv": from_csv}.get(source.suffix.lower())
    if load is None:
        raise ValueError("Use a deduplicated NFCT .xlsx or .csv.")
    total = 0
    with target.open("w", newline="", encoding="utf-8") as handle:
        writer = csv.writer(handle)
        writer.writerow(COLUMNS)
        for total, row in enumerate(load(source), 1):
            row = list(map(clean, row))
            if row[2].casefold() in CHANNELS:
                row[9] = CHANNELS[row[2].casefold()]
            writer.writerow(row)
            if total % 400_000 == 0:
                print(f"{total:,} placements read", flush=True)
    if total == 0:
        raise ValueError("No NFCT rows were found.")
    return total


def load_advertiser_map(path):
    if path is None:
        return []
    with path.open(encoding="utf-8-sig", newline="") as handle:
        reader = csv.DictReader(handle)
        if not {"advertiser", "group"} <= set(reader.fieldnames or []):
            raise ValueError("Advertiser map must have advertiser and group columns.")
        records = {clean(row["advertiser"]).casefold(): clean(row["group"])
                   for row in reader if row["advertiser"] and row["group"]}
    return list(records.items())


def build_database(staged, inputs, mapping, total, target, threads):
    with duckdb.connect(str(target)) as conn:
        conn.execute("SET threads = ?", [threads])
        conn.execute("SET memory_limit = '1500MB'")
        conn.execute("CREATE TABLE advertiser_map (advertiser_key VARCHAR PRIMARY KEY, client_group VARCHAR NOT NULL)")
        if mapping:
            conn.executemany("INSERT INTO advertiser_map VALUES (?, ?)", mapping)
        conn.execute("""
            CREATE TABLE facts AS
            WITH cleaned AS (
                SELECT *, coalesce(try_strptime(day_text, ['%d/%m/%Y','%d-%m-%Y','%Y-%m-%d'])::DATE,
                                   DATE '1899-12-30' + try_cast(try_cast(day_text AS DOUBLE) AS INTEGER)) AS day,
                       coalesce(try_cast(start_text AS TIME), TIME '00:00' + round(try_cast(start_text AS DOUBLE)*86400)*INTERVAL 1 SECOND) AS start_at,
                       coalesce(try_cast(end_text AS TIME), TIME '00:00' + round(try_cast(end_text AS DOUBLE)*86400)*INTERVAL 1 SECOND) AS end_at,
                       CASE WHEN lower(advertiser) IN ('#n/a','#ref!','n/a','na','(blank)') THEN NULL ELSE lower(advertiser) END AS advertiser_key,
                       CASE WHEN lower(display_channel) IN ('cn india tv', 'india tv') OR lower(raw_channel) IN ('cn india tv','india tv')
                            THEN 'India TV' ELSE coalesce(display_channel, raw_channel, 'Unknown') END AS channel
                FROM read_csv(?, all_varchar=true, header=true)
            ), advertisers AS (
                SELECT advertiser_key, min(advertiser) AS advertiser_label
                FROM cleaned WHERE advertiser_key IS NOT NULL GROUP BY 1
            )
            SELECT day, start_at, end_at, start_text, end_text, channel, coalesce(raw_channel, 'Unknown') AS feed,
                   channel = 'India TV' AS india, c.advertiser_key, coalesce(a.advertiser_label,'Unidentified') AS advertiser,
                   coalesce(m.client_group,'Unclassified') AS client_group, coalesce(product,'Unmarked') AS product,
                   coalesce(raw_type,'Unmarked') AS raw_type, coalesce(theme,'Unmarked') AS theme,
                   coalesce(placement_type,'Unmarked') AS placement_type, coalesce(zone,'Unmarked') AS zone,
                   CASE WHEN lower(inhouse)='yes' THEN 'Marked in-house'
                        WHEN lower(inhouse)='no' THEN 'Marked external' ELSE 'Unclassified' END AS ownership,
                   datepart('hour',start_at)::INTEGER AS hour, dayname(day) AS weekday,
                   strftime(day,'%Y-%m') AS month,
                   CASE WHEN start_at IS NULL THEN 'Unknown'
                        WHEN hour < 6 THEN '00:00–05:59'
                        WHEN hour < 12 THEN '06:00–11:59'
                        WHEN hour < 18 THEN '12:00–17:59'
                        ELSE '18:00–23:59' END AS daypart,
                   CASE WHEN start_at IS NOT NULL AND end_at IS NOT NULL
                        THEN (86400 + date_diff('second',start_at,end_at)) % 86400 END AS seconds,
                   try_cast(source_seconds AS DOUBLE) AS recorded_seconds,
                   source_month, source_hour, source_half_hour, source_duration, source_number, column_r
            FROM cleaned c LEFT JOIN advertisers a ON a.advertiser_key=c.advertiser_key
            LEFT JOIN advertiser_map m ON m.advertiser_key=c.advertiser_key ORDER BY day, channel, advertiser_key, start_at
            """, [[str(path) for path in staged]])
        actual, invalid, min_day, max_day = conn.execute(
            "SELECT count(*), count(*) FILTER (WHERE day IS NULL), min(day), max(day) FROM facts"
        ).fetchone()
        if actual != total or invalid or not min_day or not max_day:
            raise ValueError(f"Import validation failed. Expected {total:,} records, got {actual:,}; {invalid:,} invalid dates.")
        conn.execute("CREATE TABLE coverage AS SELECT day, channel, count(*) AS placements FROM facts GROUP BY 1,2")
        conn.execute("CREATE TABLE dataset (source VARCHAR, updated TIMESTAMP, records BIGINT)")
        conn.execute("INSERT INTO dataset VALUES (?, current_timestamp, ?)", [", ".join(p.name for p in inputs), actual])
        conn.execute("CHECKPOINT")
    print(f"{actual:,} placements verified, {min_day} through {max_day}", flush=True)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("source", type=Path, nargs="*", default=[DEFAULT_SOURCE],
                        help="Deduplicated master files with disjoint date ranges, including earlier years if available.")
    parser.add_argument("--advertiser-map", type=Path, help="Optional CSV with advertiser,group columns")
    parser.add_argument("--db", type=Path, default=DB_PATH)
    parser.add_argument("--threads", type=int, default=2, choices=range(1, 9))
    args = parser.parse_args()
    args.db.parent.mkdir(parents=True, exist_ok=True)
    new_database = args.db.with_name(f".{args.db.stem}-{uuid4().hex}.duckdb")
    try:
        with tempfile.TemporaryDirectory(prefix="nfct_dashboard_") as scratch:
            inputs = [Path(scratch) / f"source_{i}.csv" for i in range(len(args.source))]
            total = 0
            for source, target in zip(args.source, inputs):
                print(f"Reading {source.name}", flush=True)
                total += stage(source, target)
            build_database(inputs, args.source, load_advertiser_map(args.advertiser_map), total, new_database, args.threads)
            if len(inputs) > 1:
                with duckdb.connect(str(new_database), read_only=True) as conn:
                    # Overlapping masters can count the same placements twice.
                    low_high = [conn.execute("""
                        SELECT min(coalesce(try_strptime(day_text,['%d/%m/%Y','%d-%m-%Y','%Y-%m-%d'])::DATE,
                                            DATE '1899-12-30' + try_cast(try_cast(day_text AS DOUBLE) AS INTEGER))),
                               max(coalesce(try_strptime(day_text,['%d/%m/%Y','%d-%m-%Y','%Y-%m-%d'])::DATE,
                                            DATE '1899-12-30' + try_cast(try_cast(day_text AS DOUBLE) AS INTEGER)))
                        FROM read_csv(?, all_varchar=true, header=true)
                        """,[str(path)]).fetchone() for path in inputs]
                ranges = sorted(low_high)
                if any(a[1] >= b[0] for a,b in zip(ranges,ranges[1:])):
                    raise ValueError("Source workbooks cover overlapping dates. Combine and deduplicate them before import.")
            new_database.replace(args.db)
    finally:
        new_database.unlink(missing_ok=True)
        Path(f"{new_database}.wal").unlink(missing_ok=True)
    print(f"Published {args.db}", flush=True)


if __name__ == "__main__":
    main()
