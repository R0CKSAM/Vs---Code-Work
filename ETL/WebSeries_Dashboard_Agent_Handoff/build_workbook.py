"""Build a one-day, key-matched CMS web-series performance workbook.

Read-only inputs: captured CMS metadata, locally staged raw-request data, and
the existing dashboard's daily CSV. No CMS or shared lake files are changed.
"""
from __future__ import annotations

import json
import math
from datetime import date, datetime
from pathlib import Path
from zoneinfo import ZoneInfo

import duckdb
import xlsxwriter
from openpyxl import load_workbook

ROOT = Path(__file__).resolve().parent
DAY = date(2026, 12, 10)
OUTPUT = ROOT / "WebSeries_Performance_2026-12-10.xlsx"
CMS = json.loads((ROOT / "cms_webseries_catalogue.json").read_text(encoding="utf-8"))
COVERAGE = json.loads((ROOT / "raw_coverage.json").read_text(encoding="utf-8"))
assert not CMS["errors"], CMS["errors"]
assert len({r["video_key"] for r in CMS["records"]}) == len(CMS["records"])

con = duckdb.connect(str(ROOT / "webseries_analysis.duckdb"))
con.execute("CREATE OR REPLACE TABLE catalogue AS SELECT * FROM read_json_auto(?)", [str(ROOT / "cms_webseries_catalogue.json")])
con.execute("CREATE OR REPLACE TABLE cms AS SELECT unnest(records, recursive := true) FROM catalogue")
con.execute("CREATE OR REPLACE TABLE series_catalogue AS SELECT unnest(series, recursive := true) FROM catalogue")
con.execute("CREATE OR REPLACE TABLE season_catalogue AS SELECT unnest(seasons, recursive := true) FROM catalogue")
con.execute("CREATE OR REPLACE TABLE mapped AS SELECT v.*, c.* EXCLUDE(video_key) FROM vod_segments v JOIN cms c USING(video_key)")


def records(sql: str):
    cursor = con.execute(sql)
    return [dict(zip([x[0] for x in cursor.description], row)) for row in cursor.fetchall()]


def totals(where="true"):
    return records(f"""SELECT count(*) requests, count(distinct cliip) ips,
        count(distinct video_key) active_keys, count(distinct series_id) active_series,
        count(*)*6.0/3600 watch_hours,
        count(*) FILTER(WHERE status IN(200,206)) successful_requests,
        count(*) FILTER(WHERE status IN(200,206))*6.0/3600 successful_hours
        FROM mapped WHERE {where}""")[0]


episode_totals = totals("NOT is_teaser")
teaser_totals = totals("is_teaser")
all_totals = totals()

series = records("""WITH cat AS (
    SELECT series_id, count(*) FILTER(WHERE NOT is_teaser) cms_episodes FROM cms GROUP BY 1
), agg AS (
    SELECT series_id,
      count(distinct video_key) FILTER(WHERE NOT is_teaser) active_episodes,
      count(distinct cliip) FILTER(WHERE NOT is_teaser) ips,
      count(*) FILTER(WHERE NOT is_teaser) requests,
      count(*) FILTER(WHERE NOT is_teaser AND status IN(200,206)) successful_requests,
      count(distinct cliip) FILTER(WHERE is_teaser) teaser_ips,
      count(*) FILTER(WHERE is_teaser) teaser_requests
    FROM mapped GROUP BY 1
)
SELECT s.series_name AS "Web Series", coalesce(c.cms_episodes,0) AS "CMS Episodes",
    coalesce(a.active_episodes,0) AS "Active Episodes", coalesce(a.ips,0) AS "Distinct CLIIP",
    coalesce(a.requests,0) AS "TS Requests - All HTTP",
    coalesce(a.requests,0)*6.0/3600 AS "Est Watch Hours - All HTTP",
    coalesce(a.successful_requests,0) AS "TS Requests - HTTP 200/206",
    coalesce(a.successful_requests,0)*6.0/3600 AS "Est Watch Hours - HTTP 200/206",
    coalesce(a.requests*0.1/nullif(a.ips,0),0) AS "Avg Est Minutes per IP",
    coalesce(a.teaser_ips,0) AS "Teaser Distinct CLIIP",
    coalesce(a.teaser_requests,0)*6.0/3600 AS "Teaser Est Watch Hours",
    coalesce(a.teaser_requests,0) AS "Teaser TS Requests", s.series_id AS "Series ID"
FROM series_catalogue s LEFT JOIN cat c USING(series_id) LEFT JOIN agg a USING(series_id)
ORDER BY "Est Watch Hours - All HTTP" DESC, s.series_name""")

seasons = records("""WITH cat AS (
    SELECT series_id,season_id,count(*) FILTER(WHERE NOT is_teaser) cms_episodes FROM cms GROUP BY 1,2
), agg AS (
    SELECT series_id,season_id,
      count(distinct video_key) FILTER(WHERE NOT is_teaser) active_episodes,
      count(distinct cliip) FILTER(WHERE NOT is_teaser) ips,
      count(*) FILTER(WHERE NOT is_teaser) requests,
      count(*) FILTER(WHERE NOT is_teaser AND status IN(200,206)) successful_requests,
      count(distinct cliip) FILTER(WHERE is_teaser) teaser_ips,
      count(*) FILTER(WHERE is_teaser) teaser_requests
    FROM mapped GROUP BY 1,2
)
SELECT s.series_name AS "Web Series",s.season_name AS "CMS Season Label",
    coalesce(c.cms_episodes,0) AS "CMS Episodes",coalesce(a.active_episodes,0) AS "Active Episodes",
    coalesce(a.ips,0) AS "Distinct CLIIP",coalesce(a.requests,0) AS "TS Requests - All HTTP",
    coalesce(a.requests,0)*6.0/3600 AS "Est Watch Hours - All HTTP",
    coalesce(a.successful_requests,0)*6.0/3600 AS "Est Watch Hours - HTTP 200/206",
    coalesce(a.teaser_ips,0) AS "Teaser Distinct CLIIP",
    coalesce(a.teaser_requests,0)*6.0/3600 AS "Teaser Est Watch Hours",s.season_id AS "Season ID"
FROM season_catalogue s LEFT JOIN cat c USING(series_id,season_id) LEFT JOIN agg a USING(series_id,season_id)
ORDER BY s.series_name,try_cast(s.season_id AS integer)""")

episodes = records("""WITH a AS (
    SELECT video_key,count(distinct cliip) ips,count(*) requests,
      count(*) FILTER(WHERE status IN(200,206)) successful_requests,min(epoch) first_epoch,max(epoch) last_epoch
    FROM mapped GROUP BY 1
)
SELECT c.series_name AS "Web Series",c.season_name AS "CMS Season Label",c.episode_no AS "Episode No",
    c.content_title AS "Content Title",c.video_key AS "Video Key",
    CASE WHEN c.is_teaser THEN 'Teaser / trailer' ELSE 'Full episode' END AS "Content Type",
    c.cms_status AS "Current CMS Status",coalesce(a.ips,0) AS "Distinct CLIIP",
    coalesce(a.requests,0) AS "TS Requests - All HTTP",coalesce(a.requests,0)*6.0/3600 AS "Est Watch Hours - All HTTP",
    coalesce(a.successful_requests,0) AS "TS Requests - HTTP 200/206",
    coalesce(a.successful_requests,0)*6.0/3600 AS "Est Watch Hours - HTTP 200/206",
    strftime(to_timestamp(a.first_epoch) AT TIME ZONE 'Asia/Kolkata','%Y-%m-%d %H:%M:%S') AS "First Activity IST",
    strftime(to_timestamp(a.last_epoch) AT TIME ZONE 'Asia/Kolkata','%Y-%m-%d %H:%M:%S') AS "Last Activity IST"
FROM cms c LEFT JOIN a USING(video_key)
ORDER BY c.series_name,try_cast(c.season_id AS integer),c.is_teaser,try_cast(c.episode_no AS integer),c.content_title""")

comparison = records("""WITH r AS (
    SELECT video_key,count(*) requests,count(distinct cliip) ips FROM mapped GROUP BY 1
),d AS (
    SELECT video_key,sum(segment_count) requests,count(distinct cliip) ips FROM dashboard_series GROUP BY 1
)
SELECT c.series_name AS "Web Series",c.content_title AS "Content Title",c.video_key AS "Video Key",
    coalesce(r.requests,0) AS "Raw Lake TS Requests",coalesce(d.requests,0) AS "Dashboard TS Requests",
    coalesce(r.requests,0)-coalesce(d.requests,0) AS "Request Difference",
    coalesce(r.ips,0) AS "Raw Lake Distinct CLIIP",coalesce(d.ips,0) AS "Dashboard Distinct CLIIP",
    coalesce(r.ips,0)-coalesce(d.ips,0) AS "CLIIP Difference",
    CASE WHEN coalesce(r.requests,0)=coalesce(d.requests,0) AND coalesce(r.ips,0)=coalesce(d.ips,0)
      THEN CASE WHEN coalesce(r.requests,0)=0 THEN 'Match - no TS activity' ELSE 'Match' END ELSE 'Review difference' END AS "Check"
FROM cms c LEFT JOIN r USING(video_key) LEFT JOIN d USING(video_key)
ORDER BY coalesce(r.requests,0) DESC,c.series_name,c.content_title""")

other_vod = records("""SELECT video_key AS "Video Key",count(distinct cliip) AS "Distinct CLIIP",
    count(*) AS "TS Requests - All HTTP",count(*)*6.0/3600 AS "Est Watch Hours - All HTTP",
    count(*) FILTER(WHERE status IN(200,206))*6.0/3600 AS "Est Watch Hours - HTTP 200/206",
    string_agg(distinct host,', ' ORDER BY host) AS "CDN Hosts"
    FROM vod_segments WHERE video_key NOT IN(SELECT video_key FROM cms) GROUP BY 1 ORDER BY 3 DESC""")

checks = {
    "CMS capture has no errors": len(CMS["errors"]) == 0,
    "All 26 discovered CMS series included": len(series) == len(CMS["series"]) == 26,
    "All 36 discovered seasons included": len(seasons) == len(CMS["seasons"]) == 36,
    "233 unique CMS video keys": len(episodes) == len(CMS["records"]) == 233,
    "Series requests add to episode total": sum(r["TS Requests - All HTTP"] for r in series) == episode_totals["requests"],
    "Season requests add to episode total": sum(r["TS Requests - All HTTP"] for r in seasons) == episode_totals["requests"],
    "Episode and teaser requests reconcile": episode_totals["requests"] + teaser_totals["requests"] == all_totals["requests"],
    "Mapped and other VOD requests reconcile": all_totals["requests"] + sum(r["TS Requests - All HTTP"] for r in other_vod) == COVERAGE["vod_scope"]["segment_requests"],
    "Every mapped key matches dashboard requests": all(r["Request Difference"] == 0 for r in comparison),
    "Every mapped key matches dashboard distinct IPs": all(r["CLIIP Difference"] == 0 for r in comparison),
    "Full-day IST filter contains every input row": COVERAGE["rows_in_day"] == COVERAGE["total_rows"] and COVERAGE["invalid_timestamps"] == 0,
}
assert all(checks.values()), checks

wb = xlsxwriter.Workbook(str(OUTPUT), {"strings_to_formulas": False, "strings_to_urls": False})
wb.set_properties({"title": "Web Series Performance - 10 December 2026", "company": "Veto Streaming", "comments": "CMS video-key match to daily STREAM TS request data"})
navy, orange = "#102F54", "#F46A20"
title_fmt = wb.add_format({"font_name": "Aptos Display", "font_size": 20, "bold": True, "font_color": navy})
sub_fmt = wb.add_format({"font_name": "Aptos", "font_size": 10, "font_color": "#52657A", "text_wrap": True})
head_fmt = wb.add_format({"bold": True, "font_color": "white", "bg_color": navy, "text_wrap": True, "valign": "vcenter", "border": 0})
number_fmt = wb.add_format({"num_format": "#,##0", "font_color": "#172B4D"})
hours_fmt = wb.add_format({"num_format": "#,##0.000", "font_color": "#172B4D"})
minutes_fmt = wb.add_format({"num_format": "#,##0.0", "font_color": "#172B4D"})
wrap_fmt = wb.add_format({"font_color": "#172B4D", "text_wrap": True, "valign": "top"})
pass_fmt = wb.add_format({"font_color": "#146C43", "bg_color": "#E8F5EC", "bold": True})
table_no = 0


def cell(value):
    if isinstance(value, float) and (math.isnan(value) or math.isinf(value)):
        return None
    return value


def make_table(name, title, rows, subtitle):
    global table_no
    sheet = wb.add_worksheet(name)
    sheet.hide_gridlines(2)
    sheet.set_zoom(90)
    headers = list(rows[0])
    sheet.merge_range(0, 0, 0, len(headers) - 1, title, title_fmt)
    sheet.merge_range(1, 0, 1, len(headers) - 1, subtitle, sub_fmt)
    sheet.set_row(1, 32)
    sheet.set_row(3, 42)
    columns = []
    for index, header in enumerate(headers):
        fmt = hours_fmt if "Hours" in header else minutes_fmt if "Minutes" in header else number_fmt
        if header in ("Web Series", "CMS Season Label", "Content Title", "Meaning", "Source URL", "CDN Hosts"):
            fmt = wrap_fmt
        width = 28 if header in ("Web Series", "CMS Season Label") else 48 if header == "Content Title" else 18
        if header in ("Check", "Check / Metric"):
            width = 46
        if header in ("Value / Result", "Meaning"):
            width = 65
        if "Activity" in header or "Published" in header or "Modified" in header:
            width = 24
        if header in ("Source URL", "CDN Hosts"):
            width = 65
        sheet.set_column(index, index, width, fmt)
        columns.append({"header": header, "header_format": head_fmt, "format": fmt})
    table_no += 1
    sheet.add_table(3, 0, 3 + len(rows), len(headers) - 1, {
        "name": f"ReportTable{table_no}", "style": "Table Style Medium 2", "columns": columns,
        "data": [[cell(r[h]) for h in headers] for r in rows],
    })
    if name == "Read Me":
        for row_index, row in enumerate(rows, start=4):
            sheet.set_row(row_index, max(32, 15 * math.ceil(len(row["Meaning"]) / 65)))
    elif "Web Series" in headers:
        sheet.set_default_row(30)
        sheet.set_row(3, 42)
    sheet.freeze_panes(4, 1)
    sheet.set_landscape()
    sheet.fit_to_pages(1, 0)
    sheet.repeat_rows(0, 3)
    return sheet


overview = wb.add_worksheet("Overview")
overview.hide_gridlines(2)
overview.set_zoom(90)
overview.set_column("A:A", 34)
overview.set_column("B:B", 20)
overview.set_column("C:D", 25)
overview.set_column("E:F", 20)
overview.merge_range("A1:F2", "WEB SERIES | DAILY PERFORMANCE", title_fmt)
overview.merge_range("A3:F3", "10 December 2026 · 00:00–23:59:59 IST · STREAM lake + current CMS catalogue", sub_fmt)
overview.set_row(2, 25)
overview.merge_range("A5:F5", "Distinct IPs and watch hours are calculated separately for each scope below.", sub_fmt)
scope_rows = []
for label, values in [("Full episodes", episode_totals), ("Teasers / trailers", teaser_totals), ("All mapped series content", all_totals)]:
    scope_rows.append([label, values["ips"], values["watch_hours"], values["successful_hours"], values["requests"], values["active_keys"]])
overview.add_table(6, 0, 9, 5, {
    "name": "ScopeTotals", "style": "Table Style Medium 2",
    "columns": [{"header": h, "header_format": head_fmt, "format": hours_fmt if "Hours" in h else number_fmt}
                for h in ["Scope", "Distinct CLIIP", "Est Watch Hours - All HTTP", "Est Watch Hours - 200/206", "TS Requests - All HTTP", "Active Video Keys"]],
    "data": scope_rows,
})
overview.set_row(6, 44)
overview.merge_range("A12:F12", f"Catalogue: 26 series · 36 seasons · 193 full episodes · 40 teasers. {episode_totals['active_series']} series had episode TS activity.", sub_fmt)
overlap = episode_totals["ips"] + teaser_totals["ips"] - all_totals["ips"]
overview.merge_range("A13:F13", f"{overlap} IPs watched both episodes and teasers. IP totals overlap across scopes and series; do not add them.", sub_fmt)

series_sheet = make_table("Series", "Web-series totals · Full episodes", series, "10 Dec 2026 IST. Main columns exclude teasers; teaser activity has separate columns. IPs are deduplicated within each series.")
series_sheet.conditional_format(4, 5, 3 + len(series), 5, {"type": "data_bar", "bar_color": "#F46A20"})
make_table("Seasons", "Season totals · Full episodes", seasons, "CMS season labels are preserved. Episode-only totals; distinct IPs are recalculated per season.")
make_table("Episodes", "Episode and teaser detail", episodes, "Filter Content Type to separate full episodes from teasers. Zero means no matching TS requests in this one-day sample.")
make_table("Dashboard Check", "Raw lake versus existing dashboard export", comparison, "Matched by video key against vod_stream_query_events_2026-12-10.csv. Zero differences confirm request and IP-count agreement.")
make_table("Other VOD Keys", "Other VOD keys · outside this series catalogue", other_vod, "These may be ordinary VOD, historical/deleted items or unlisted series. Absence from this current web-series catalogue is not proof of missing log data.")

catalogue_rows = [{
    "Web Series": r["series_name"], "CMS Season Label": r["season_name"], "Episode No": r["episode_no"],
    "Content Title": r["content_title"], "Video Key": r["video_key"],
    "Content Type": "Teaser / trailer" if r["is_teaser"] else "Full episode",
    "Current CMS Status": r["cms_status"], "Published - CMS Text": r["published_at"],
    "Modified - CMS Text": r["modified_at"], "Series ID": r["series_id"], "Season ID": r["season_id"],
    "CMS Video ID": r["cms_video_id"], "Source URL": r["listing_url"],
} for r in sorted(CMS["records"], key=lambda r: (r["series_name"], int(r["season_id"]), r["is_teaser"], r["episode_no"]))]
make_table("CMS Catalogue", "Captured CMS series-to-video mapping", catalogue_rows, "Current catalogue captured on 11 Dec 2026. Includes published, deactivated and WIP items. Titles and statuses are not historical snapshots for 10 Dec.")

duplicate_result = records('SELECT count(*) AS group_count,coalesce(sum(raw_rows-distinct_full_rows),0) AS exact_duplicate_rows FROM duplicate_audit')[0]
validation = [{"Check / Metric": k, "Value / Result": "PASS" if v else "FAIL"} for k, v in checks.items()]
validation.extend({"Check / Metric": k, "Value / Result": v} for k, v in [
    ("Raw lake rows in requested IST day", COVERAGE["rows_in_day"]),
    ("Raw lake observed start", COVERAGE["first_ist"]), ("Raw lake observed end", COVERAGE["last_ist"]),
    ("VOD-scope TS request rows", COVERAGE["vod_scope"]["segment_requests"]),
    ("Mapped series TS request rows", all_totals["requests"]),
    ("Active mapped video keys", all_totals["active_keys"]),
    ("Suspected repeated request signatures", duplicate_result["group_count"]),
    ("Identical full-row duplicates among those signatures", int(duplicate_result["exact_duplicate_rows"])),
    ("Additional rows removed", 0),
    ("CMS fetched pages", len(CMS["pages"])),
    ("CMS pagination rows recovered beyond first pages", len(CMS["records"]) - 225),
])
make_table("Validation", "Validation and coverage", validation, "No shared files or CMS records were modified. Repeated request signatures differed in original fields and were retained; no extra deduplication was applied.")

captured = datetime.fromisoformat(CMS["captured_at"].replace("Z", "+00:00")).astimezone(ZoneInfo("Asia/Kolkata")).isoformat()
methods = [
    ("Report day", "2026-12-10 00:00:00 inclusive to 2026-12-11 00:00:00 exclusive; Asia/Kolkata (IST)."),
    ("Date filtering", "reqTimeSec is interpreted as epoch seconds and filtered to the exact IST day; both Parquet files in the day folder are read."),
    ("Watch-hours formula", "Estimated watch hours = TS request rows × 6 seconds / 3600. This reproduces the current dashboard model."),
    ("All HTTP", "Primary request and watch-hour columns retain every HTTP status; successful columns use HTTP 200 and 206 only."),
    ("Estimate limitations", "CDN requests are not player telemetry. Retries, partial responses, final-segment duration and non-viewing traffic can affect estimates; this is not exact human viewing time."),
    ("Distinct CLIIP", "COUNT(DISTINCT normalized cliIP) among TS request rows in the relevant episode/season/series scope. Manifest-only attempts are excluded."),
    ("IPs versus people", "A client IP is not a verified person or device. Shared networks and IP changes can undercount or overcount people."),
    ("No summing IP counts", "Overview totals are independently deduplicated across all relevant episodes. Do not sum episode, season or series distinct-IP counts."),
    ("Series identity", "Exact CMS video key matched primarily to the fourth normalized request-path component; filename/host fallbacks are used for legacy layouts."),
    ("Teasers", "CMS Is Teaser flag or an explicit teaser/trailer Episode No classifies teaser content. Main Series and Seasons columns exclude it; Overview shows it separately."),
    ("Catalogue capture IST", captured),
    ("Historical title caveat", "Current CMS labels are used for old requests. This report does not claim that today's title, status or series membership is unchanged from 10 December."),
    ("Available catalogue scope", "All 26 series and 36 seasons exposed by the signed-in CMS dropdown were fetched. Deleted or unlisted historical series cannot be recovered from this snapshot alone."),
    ("Pagination", "Four seasons had additional rows at pageLimit=10 despite no ordinary next-page hyperlinks; 8 extra keys were recovered. 233 keys are unique."),
    ("Repeated signatures", "52 repeated VOD request signatures were compared across every original field; none were identical full rows. No records were removed."),
    ("Dashboard comparison", "The existing daily event export contains the same 119 active mapped video keys, 144279 TS requests and 591 distinct IPs. Per-key request and IP differences are zero."),
    ("Input completeness", "The available processed day folder spans the full day. This report does not independently audit S3 delivery or account for logs absent from the shared lake."),
    ("Lake path", str(Path(COVERAGE["files"][0]["path"]).parent)),
    ("CMS source", CMS["source"]),
    ("Existing dashboard", "Z:/Vs - Code Work/ETL/output/exports/vod_stream_query_analysis_dashboard.html"),
]
make_table("Read Me", "Definitions and scope", [{"Check / Metric": k, "Meaning": v} for k, v in methods], "Read this before presenting the totals as audience or viewing time. All workbook metrics are numeric and usable without formula recalculation.")

chart = wb.add_chart({"type": "bar"})
last = min(10, len(series)) + 3
chart.add_series({"name": "Estimated episode watch hours", "categories": ["Series", 4, 0, last, 0], "values": ["Series", 4, 5, last, 5], "fill": {"color": orange}, "border": {"none": True}, "data_labels": {"value": True, "num_format": "0.00"}})
chart.set_title({"name": "Top series by estimated episode watch hours"})
chart.set_y_axis({"reverse": True})
chart.set_x_axis({"name": "Estimated hours · all HTTP", "major_gridlines": {"visible": True, "line": {"color": "#E5EBF1"}}})
chart.set_legend({"none": True})
chart.set_chartarea({"border": {"none": True}})
chart.set_size({"width": 850, "height": 350})
overview.insert_chart("A16", chart)
overview.merge_range("A35:F36", "All mapped keys agree with the existing dashboard export. Use the Series, Seasons and Episodes tabs for filters and detail. Watch hours are a 6-second-per-request estimate, not measured viewing time.", sub_fmt)
overview.freeze_panes(6, 1)
overview.activate()
wb.close()
con.close()

# Check the actual saved artifact, not only its in-memory calculations.
saved = load_workbook(OUTPUT, read_only=True, data_only=True)
assert saved["Overview"]["B8"].value == episode_totals["ips"]
assert math.isclose(saved["Overview"]["C8"].value, episode_totals["watch_hours"], abs_tol=1e-9)
assert saved["Series"].max_row == len(series) + 4
assert saved["Episodes"].max_row == len(episodes) + 4
assert saved["Dashboard Check"].max_row == len(comparison) + 4
saved.close()
report = {
    "output": str(OUTPUT), "date_ist": str(DAY), "cms_series": len(series), "cms_seasons": len(seasons),
    "cms_video_keys": len(episodes), "full_episodes": episode_totals, "teasers": teaser_totals,
    "all_mapped": all_totals, "ips_in_both_scopes": overlap, "validation": checks,
    "exact_full_row_duplicates": int(duplicate_result["exact_duplicate_rows"]), "file_bytes": OUTPUT.stat().st_size,
}
(ROOT / "report_validation.json").write_text(json.dumps(report, indent=2), encoding="utf-8")
print(json.dumps(report, indent=2))
