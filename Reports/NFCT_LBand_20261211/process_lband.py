"""Stream large XLSX files, filter mapped L Band, deduplicate spots and report.

Original workbooks are read-only. XML is streamed to avoid loading million-row
worksheets into memory. Filtered Parquet chunks are cached for safe reruns.
"""
from __future__ import annotations

from collections import Counter
from datetime import date, datetime, timedelta
import json
import math
from pathlib import Path
import re
import time
import zipfile

import duckdb
from lxml import etree as ET
import pyarrow as pa
import pyarrow.parquet as pq
import xlsxwriter
from openpyxl import load_workbook

ROOT = Path(__file__).resolve().parent
BOOKS = [
    Path(r"Y:\NFCT\Non FCT Master 2026.xlsx"),
    Path("Y:/NFCT/Non FCT Master Apr'26 to Wk 44'26.xlsx"),
    Path("Y:/NFCT/Non FCT Master Jul'26 onwards.xlsx"),
]
BOOKS.sort(key=lambda p: p.stat().st_mtime_ns, reverse=True)
TAG = "{http://schemas.openxmlformats.org/spreadsheetml/2006/main}"
STARTED = time.monotonic()


def norm(value):
    return " ".join(str(value or "").strip().split()).upper()


def blank(value):
    return norm(value) in ("", "#N/A", "N/A", "NA", "NULL", "#VALUE!", "#REF!")


def number(value):
    try:
        n = float(value)
        return n if math.isfinite(n) else None
    except (TypeError, ValueError):
        return None


def seconds(value, excel_fraction=False):
    value = str(value or "").strip()
    n = number(value)
    if n is not None:
        n *= 86400 if excel_fraction else 1
    else:
        m = re.fullmatch(r"(\d+):(\d{1,2}):(\d{1,2}(?:\.\d+)?)", value)
        if not m:
            return None
        n = int(m[1]) * 3600 + int(m[2]) * 60 + float(m[3])
    if n < 0:
        return None
    return float(round(n)) if abs(n - round(n)) < 0.0001 else round(n, 6)


def clock(value):
    n = seconds(value, excel_fraction=True)
    if n is None:
        return norm(value)
    hours, rest = divmod(n, 3600)
    minutes, secs = divmod(rest, 60)
    return f"{int(hours):02}:{int(minutes):02}:{secs:09.6f}".rstrip("0").rstrip(".")


def parse_date(value, epoch):
    s = str(value or "").strip()
    for fmt in ("%d/%m/%Y", "%d-%m-%Y", "%Y-%m-%d", "%d/%m/%y", "%d-%b-%Y"):
        try:
            return datetime.strptime(s, fmt).date().isoformat()
        except ValueError:
            pass
    n = number(s)
    if n is not None and 1 <= n <= 100000:
        return (epoch + timedelta(days=n)).date().isoformat()
    return None


def clear(element):
    element.clear()
    while element.getprevious() is not None:
        del element.getparent()[0]


str_fields = [
    "broadcast_date", "month", "date_raw", "channel_key", "channel_raw", "channel_mapped",
    "start_time", "end_time", "duration_key", "product", "product_key", "raw_type", "raw_type_key",
    "theme", "theme_key", "advertiser", "inhouse", "zone", "seconds_source", "date_key", "source_file",
]
SCHEMA = pa.schema([(k, pa.string()) for k in str_fields] + [
    ("duration_seconds", pa.float64()), ("ad_seconds", pa.float64()),
    ("source_priority", pa.int32()), ("source_row", pa.int64()),
])
stats = []

for priority, path in enumerate(BOOKS):
    cache = ROOT / f"source_{priority}_lband.parquet"
    manifest = cache.with_suffix(".json")
    fingerprint = {"path": str(path), "bytes": path.stat().st_size, "mtime_ns": path.stat().st_mtime_ns}
    if cache.exists() and manifest.exists():
        prior = json.loads(manifest.read_text(encoding="utf-8"))
        if prior.get("fingerprint") == fingerprint and prior.get("complete"):
            stats.append(prior)
            print("Using verified extraction cache:", path.name, flush=True)
            continue
    print("Streaming:", path.name, flush=True)
    info = {"fingerprint": fingerprint, "source_priority": priority, "data_rows": 0, "lband_rows": 0,
            "blank_rows_ignored": 0, "channels": {}, "types": {}, "seconds_source": {}, "invalid_dates": 0,
            "missing_seconds": 0, "duration_mismatches": 0, "started_at": datetime.now().isoformat()}
    type_counts, source_counts = Counter(), Counter()
    date_cache, clock_cache = {}, {}
    batch = []
    with zipfile.ZipFile(path) as archive:
        strings = []
        with archive.open("xl/sharedStrings.xml") as stream:
            for _, element in ET.iterparse(stream, events=["end"], tag=TAG + "si"):
                strings.append("".join(t.text or "" for t in element.iter(TAG + "t")))
                clear(element)
        workbook = ET.fromstring(archive.read("xl/workbook.xml"))
        prop = workbook.find(TAG + "workbookPr")
        epoch = datetime(1904, 1, 1) if prop is not None and prop.get("date1904") in ("1", "true") else datetime(1899, 12, 30)
        relationships = {r.get("Id"): r.get("Target") for r in ET.fromstring(archive.read("xl/_rels/workbook.xml.rels"))}
        sheet = next(s for s in workbook.find(TAG + "sheets") if s.get("name") == "Data")
        target = relationships[sheet.get("{http://schemas.openxmlformats.org/officeDocument/2006/relationships}id")]
        target = target.lstrip("/") if target.startswith("/") else "xl/" + target

        def value(cell):
            v = cell.find(TAG + "v")
            text = v.text if v is not None else ""
            if cell.get("t") == "s":
                return strings[int(text)] if text else ""
            if cell.get("t") == "inlineStr":
                return "".join(t.text or "" for t in cell.iter(TAG + "t"))
            return text or ""

        with pq.ParquetWriter(str(cache), SCHEMA, compression="zstd", use_dictionary=True) as writer:
            with archive.open(target) as stream:
                for _, row in ET.iterparse(stream, events=["end"], tag=TAG + "row"):
                    row_no = int(row.get("r", "0"))
                    if row_no <= 4:
                        if row_no == 4:
                            header = {re.sub(r"\d", "", c.get("r", "")): value(c) for c in row}
                            assert norm(header.get("M")) == "TYPE", header
                            assert norm(header.get("O")) == "DURATION IN SECONDS", header
                        clear(row)
                        continue
                    cells = {re.sub(r"\d", "", c.get("r", "")): c for c in row}
                    raw_channel = value(cells["C"]) if "C" in cells else ""
                    if blank(raw_channel):
                        info["blank_rows_ignored"] += 1
                        clear(row)
                        continue
                    info["data_rows"] += 1
                    channel_key = norm(raw_channel)
                    mapped = value(cells["J"]) if "J" in cells else ""
                    display = raw_channel.strip() if blank(mapped) else mapped.strip()
                    if channel_key not in info["channels"] or info["channels"][channel_key] == raw_channel.strip():
                        info["channels"][channel_key] = display
                    mapped_type = value(cells["M"]) if "M" in cells else ""
                    type_counts[mapped_type or "(blank)"] += 1
                    if re.sub(r"[\s_-]", "", mapped_type).upper() != "LBAND":
                        if info["data_rows"] % 200000 == 0:
                            print(f"  {info['data_rows']:,} rows scanned; {info['lband_rows']:,} LBand", flush=True)
                        clear(row)
                        continue
                    values = {col: value(c) for col, c in cells.items()}
                    raw_date = values.get("A", "")
                    if raw_date not in date_cache:
                        date_cache[raw_date] = parse_date(raw_date, epoch)
                    day = date_cache[raw_date]
                    if day is None:
                        info["invalid_dates"] += 1
                    start, end = values.get("D", ""), values.get("E", "")
                    for t in (start, end):
                        if t not in clock_cache:
                            clock_cache[t] = clock(t)
                    duration = seconds(values.get("F"), excel_fraction=True)
                    ad = seconds(values.get("O"))
                    origin = "Duration in Seconds (cached O)"
                    if ad is None:
                        ad = duration
                        origin = "DURATION x 86400 (fallback F)" if ad is not None else "Missing / invalid"
                    if ad is None:
                        info["missing_seconds"] += 1
                    if ad is not None and duration is not None and abs(ad - duration) > 0.0001:
                        info["duration_mismatches"] += 1
                    source_counts[origin] += 1
                    product, raw_type, theme = (values.get(c, "").strip() for c in ("G", "H", "I"))
                    batch.append({
                        "broadcast_date": day, "month": day[:7] if day else "Unknown date", "date_raw": raw_date,
                        "channel_key": channel_key, "channel_raw": raw_channel.strip(), "channel_mapped": display,
                        "start_time": clock_cache[start], "end_time": clock_cache[end],
                        "duration_seconds": duration, "duration_key": str(duration) if duration is not None else norm(values.get("F")),
                        "product": product, "product_key": norm(product), "raw_type": raw_type, "raw_type_key": norm(raw_type),
                        "theme": theme, "theme_key": norm(theme), "advertiser": values.get("N", "").strip(),
                        "inhouse": values.get("Q", "").strip(), "zone": values.get("S", "").strip(),
                        "ad_seconds": ad, "seconds_source": origin, "date_key": day or "RAW:" + norm(raw_date),
                        "source_priority": priority, "source_file": path.name, "source_row": row_no,
                    })
                    info["lband_rows"] += 1
                    if len(batch) >= 25000:
                        writer.write_table(pa.Table.from_pylist(batch, schema=SCHEMA))
                        batch.clear()
                    if info["data_rows"] % 200000 == 0:
                        print(f"  {info['data_rows']:,} rows scanned; {info['lband_rows']:,} LBand", flush=True)
                    clear(row)
                if batch:
                    writer.write_table(pa.Table.from_pylist(batch, schema=SCHEMA))
                    batch.clear()
    info.update(complete=True, types=dict(type_counts), seconds_source=dict(source_counts), finished_at=datetime.now().isoformat())
    manifest.write_text(json.dumps(info, indent=2), encoding="utf-8")
    stats.append(info)
    print(f"Finished {path.name}: {info['data_rows']:,} data rows; {info['lband_rows']:,} LBand rows", flush=True)

print("Deduplicating overlapping LBand records...", flush=True)
con = duckdb.connect(str(ROOT / "analysis.duckdb"), config={"threads": 4, "memory_limit": "2GB", "temp_directory": str(ROOT / "scratch")})
inputs = [str(ROOT / f"source_{i}_lband.parquet") for i in range(len(BOOKS))]
con.read_parquet(inputs).create_view("candidates", replace=True)
KEY = "date_key,channel_key,start_time,end_time,duration_key,product_key,raw_type_key,theme_key"
con.execute(f"""CREATE OR REPLACE TABLE ranked AS SELECT *,
    row_number() OVER(PARTITION BY {KEY} ORDER BY source_priority,source_row) duplicate_rank,
    count(*) OVER(PARTITION BY {KEY}) copies_in_inputs,
    max(ad_seconds) OVER(PARTITION BY {KEY}) - min(ad_seconds) OVER(PARTITION BY {KEY}) seconds_spread
    FROM candidates""")
con.execute("CREATE OR REPLACE VIEW deduped AS SELECT * EXCLUDE(duplicate_rank) FROM ranked WHERE duplicate_rank=1")
channels = {}
for s in stats:  # latest-modified workbook first
    for k, name in s["channels"].items():
        channels.setdefault(k, name)
con.execute("CREATE OR REPLACE TABLE channels(channel_key VARCHAR,channel VARCHAR)")
con.executemany("INSERT INTO channels VALUES (?,?)", list(channels.items()))


def query(sql):
    cursor = con.execute(sql)
    return [dict(zip([v[0] for v in cursor.description], row)) for row in cursor.fetchall()]


summary = query("""SELECT c.channel AS Channel,coalesce(a.spots,0) AS "Unique LBand Spots",
    coalesce(a.ad_sec_total,0) AS "Ad Time Sec",coalesce(a.ad_sec_total,0)/60 AS "Ad Time Min",
    coalesce(a.ad_sec_total,0)/3600 AS "Ad Time Hours",a.first_date AS "First Date",a.last_date AS "Last Date",
    coalesce(a.day_count,0) AS "Days with LBand",coalesce(a.bad,0) AS "Missing Seconds Rows"
    FROM channels c LEFT JOIN(SELECT channel_key,count(*) spots,round(sum(ad_seconds),6) AS ad_sec_total,
      min(broadcast_date) first_date,max(broadcast_date) last_date,count(distinct broadcast_date) AS day_count,
      count(*) FILTER(WHERE ad_seconds IS NULL) bad FROM deduped GROUP BY 1)a USING(channel_key)
    ORDER BY "Ad Time Sec" DESC,c.channel""")
monthly = query("""SELECT c.channel AS Channel,d.month AS Month,count(*) AS "Unique LBand Spots",
    round(sum(d.ad_seconds),6) AS "Ad Time Sec",sum(d.ad_seconds)/3600 AS "Ad Time Hours"
    FROM deduped d JOIN channels c USING(channel_key) GROUP BY 1,2 ORDER BY 2,1""")
daily = query("""SELECT d.broadcast_date AS Date,c.channel AS Channel,count(*) AS "Unique LBand Spots",
    round(sum(d.ad_seconds),6) AS "Ad Time Sec",sum(d.ad_seconds)/3600 AS "Ad Time Hours"
    FROM deduped d JOIN channels c USING(channel_key) GROUP BY 1,2 ORDER BY 1,2""")
audit = query("""SELECT source_file AS "Source Workbook",count(*) AS "LBand Before Dedupe",
    count(*) FILTER(WHERE duplicate_rank=1) AS "Unique Records Retained",
    count(*) FILTER(WHERE duplicate_rank>1) AS "Duplicate Copies Removed",
    min(broadcast_date) AS "First LBand Date",max(broadcast_date) AS "Last LBand Date"
    FROM ranked GROUP BY source_file,source_priority ORDER BY source_priority""")
for r in audit:
    s = next(s for s in stats if Path(s["fingerprint"]["path"]).name == r["Source Workbook"])
    r["Data Rows Scanned"] = s["data_rows"]
    r["Workbook Last Modified"] = datetime.fromtimestamp(s["fingerprint"]["mtime_ns"] / 1e9).isoformat(timespec="seconds")
conflicts = query("""SELECT source_file AS "Retained Source",source_row AS "Excel Row",broadcast_date AS Date,
    channel_raw AS Channel,start_time AS "Start Time",end_time AS "End Time",product AS Product,
    ad_seconds AS "Retained Ad Time Sec",seconds_spread AS "Seconds Difference Across Copies"
    FROM ranked WHERE duplicate_rank=1 AND seconds_spread>0.0001""")
invalid = query("""SELECT source_file AS "Source Workbook",source_row AS "Excel Row",date_raw AS "Source Date",
    channel_raw AS Channel,product AS Product,ad_seconds AS "Ad Time Sec",seconds_source AS "Seconds Source"
    FROM deduped WHERE ad_seconds IS NULL OR broadcast_date IS NULL""")
totals = query("""SELECT count(*) spots,round(sum(ad_seconds),6) ad_seconds,
    min(broadcast_date) first_date,max(broadcast_date) last_date,
    count(*) FILTER(WHERE ad_seconds IS NULL) missing_seconds,
    count(*) FILTER(WHERE broadcast_date IS NULL) invalid_dates FROM deduped""")[0]
before = con.execute("SELECT count(*) FROM candidates").fetchone()[0]
removed = before - totals["spots"]
assert sum(s["lband_rows"] for s in stats) == before
assert sum(r["Unique LBand Spots"] for r in summary) == totals["spots"]
assert abs(sum(r["Ad Time Sec"] for r in summary) - totals["ad_seconds"]) < 0.01
assert abs(sum(r["Ad Time Sec"] or 0 for r in monthly) - totals["ad_seconds"]) < 0.01
assert sum(r["Duplicate Copies Removed"] for r in audit) == removed
assert con.execute("SELECT sum(copies_in_inputs)-count(*) FROM deduped").fetchone()[0] == removed
assert all(Path(s["fingerprint"]["path"]).stat().st_size == s["fingerprint"]["bytes"] and Path(s["fingerprint"]["path"]).stat().st_mtime_ns == s["fingerprint"]["mtime_ns"] for s in stats), "An input changed during processing"
detail_path = ROOT / "LBand_Deduplicated_Records.parquet"
con.execute("""COPY(SELECT broadcast_date,channel_raw,channel_mapped,start_time,end_time,duration_seconds,
    product,raw_type,theme,'L Band' AS type,advertiser,ad_seconds,inhouse,zone,
    source_file,source_row,copies_in_inputs FROM deduped ORDER BY broadcast_date,channel_key,start_time)
    TO ? (FORMAT PARQUET, COMPRESSION ZSTD)""", [str(detail_path)])

output = ROOT / "LBand_Channel_Ad_Time_Deduped.xlsx"
workbook = xlsxwriter.Workbook(str(output), {"strings_to_formulas": False, "strings_to_urls": False})
title = workbook.add_format({"bold": True, "font_size": 18, "font_color": "#102F54"})
header = workbook.add_format({"bold": True, "bg_color": "#102F54", "font_color": "white", "text_wrap": True, "valign": "vcenter"})
num = workbook.add_format({"num_format": "#,##0"})
decimal = workbook.add_format({"num_format": "#,##0.00"})
fractional_seconds = con.execute("SELECT count(*) FROM deduped WHERE abs(ad_seconds-round(ad_seconds))>0.000001").fetchone()[0]
sec_fmt = workbook.add_format({"num_format": "#,##0.000000" if fractional_seconds else "#,##0"})
wrap = workbook.add_format({"text_wrap": True, "valign": "top"})
note = workbook.add_format({"font_color": "#52657A", "text_wrap": True})


def tab(name, rows, heading, subtitle=""):
    sheet = workbook.add_worksheet(name)
    sheet.hide_gridlines(2)
    sheet.freeze_panes(4, 1)
    sheet.set_zoom(90)
    if not rows:
        sheet.write(0, 0, heading, title)
        sheet.write(3, 0, "None found.")
        return sheet
    cols = list(rows[0])
    sheet.merge_range(0, 0, 0, len(cols)-1, heading, title)
    sheet.merge_range(1, 0, 1, len(cols)-1, subtitle, note)
    sheet.set_row(1, 32)
    sheet.set_row(3, 42)
    for i, col in enumerate(cols):
        width = 48 if "Workbook" in col or "Source" in col or col in ("Rule", "Meaning") else 30 if col in ("Channel", "Product") else 22
        sheet.set_column(i, i, width, wrap if col in ("Rule", "Meaning") else decimal if "Hours" in col or "Min" in col else sec_fmt if col in ("Ad Time Sec", "Retained Ad Time Sec", "Seconds Difference Across Copies") else num)
    sheet.add_table(3, 0, 3+len(rows), len(cols)-1, {"columns": [{"header": c, "header_format": header} for c in cols],
        "data": [[r[c] for c in cols] for r in rows], "style": "Table Style Medium 2"})
    return sheet


primary = tab("Channel Totals", summary, "L BAND | CHANNEL AD TIME AFTER DEDUPE",
    f"All three workbooks combined · {totals['first_date']} to {totals['last_date']} · {totals['spots']:,} unique spots · {removed:,} duplicate copies removed")
footer = len(summary) + 6
primary.write(footer, 0, "ALL CHANNELS", header)
primary.write(footer, 1, totals["spots"], num)
primary.write(footer, 2, totals["ad_seconds"], sec_fmt)
primary.write(footer, 3, totals["ad_seconds"] / 60, decimal)
primary.write(footer, 4, totals["ad_seconds"] / 3600, decimal)
primary.conditional_format(4, 2, 3+len(summary), 2, {"type": "data_bar", "bar_color": "#F46A20"})
tab("Monthly", monthly, "Monthly LBand ad time", "Same deduplicated spots as Channel Totals; no extra date or advertiser filters.")
tab("Daily", daily, "Daily LBand ad time", "Dates follow the original workbook DATE field; no timezone shift is applied.")
tab("Source Audit", audit, "Source overlap and retained records", "When copies overlap, the latest-modified workbook takes priority. No original workbook was edited.")
tab("Conflicting Seconds", conflicts, "Copies with conflicting ad seconds", "Same original spot identity but different derived seconds; newest workbook retained.")
tab("Missing Values", invalid, "Rows needing a data-quality check", "Missing seconds are not silently treated as measured zero; affected row counts remain visible in Channel Totals.")
methods = [
    ("Filter", "Mapped Type column M equals L Band (case/space/hyphen/underscore variants normalized). Raw TYPE is retained as a separate source field."),
    ("Ad seconds", "Column O: Duration in Seconds. If its cached value is unavailable, calculate column F DURATION x 86400. Floating-point noise within 0.0001 second of a whole second is removed."),
    ("Deduplication identity", "Original DATE, Channel, START TIME, END TIME, DURATION, PRODUCT, Raw TYPE and THEME. Dates/times and whitespace/case are normalized. Product and theme remain part of the key so simultaneous different creatives are not combined."),
    ("Derived columns", "Month, mapped Channels/Type, Hour, Half an Hour, Advertiser, ad seconds, Number, Inhouse and Zone are not deduplication keys; copied formulas and mapping changes must not create extra spots."),
    ("Channel names", "Identity uses the original Channel column C. Display names use mapped Channels column J where available, otherwise the source name. All channels observed in the Data sheets are included, even with zero matching LBand spots."),
    ("Duplicate preference", "Retain the copy from the most recently modified workbook; within that workbook keep its first source row. Source Audit shows the actual precedence and removed counts."),
    ("Exclusions", "Report format and Sheet1 lookup worksheets are excluded. No advertiser, inhouse, product, date or channel restriction is added."),
    ("Detail data", "All deduplicated records with retained source workbook/row and copy counts are saved separately as LBand_Deduplicated_Records.parquet; the Excel report contains channel, monthly and daily totals."),
    ("Input LBand rows", before), ("Unique LBand spots", totals["spots"]), ("Duplicate copies removed", removed),
    ("Total Ad Time Sec", totals["ad_seconds"]), ("Missing seconds after dedupe", totals["missing_seconds"]),
    ("Invalid dates after dedupe", totals["invalid_dates"]), ("Conflicting seconds groups", len(conflicts)),
]
method_sheet = tab("Read Me", [{"Rule": k, "Meaning": v} for k,v in methods], "Definitions and validation")
method_sheet.set_column(1, 1, 110, wrap)
for i in range(4, 4+len(methods)):
    method_sheet.set_row(i, 45)
workbook.close()
con.close()
saved = load_workbook(output, read_only=True, data_only=True)
assert saved["Channel Totals"].max_row == footer + 1
assert sum(float(r[2] or 0) for r in saved["Channel Totals"].iter_rows(min_row=5,max_row=4+len(summary),values_only=True)) == sum(r["Ad Time Sec"] for r in summary)
saved.close()
result = {"output": str(output), "detail": str(detail_path), "input_lband_rows": before,
          "unique_lband_spots": totals["spots"], "duplicates_removed": removed, "total_ad_seconds": totals["ad_seconds"],
          "channels": len(summary), "date_start": totals["first_date"], "date_end": totals["last_date"],
          "missing_seconds": totals["missing_seconds"], "invalid_dates": totals["invalid_dates"], "seconds_conflicts": len(conflicts),
          "originals_unchanged": True, "channel_totals": summary, "elapsed_seconds": round(time.monotonic()-STARTED,1)}
(ROOT / "validation.json").write_text(json.dumps(result,indent=2), encoding="utf-8")
print(json.dumps(result,indent=2),flush=True)
