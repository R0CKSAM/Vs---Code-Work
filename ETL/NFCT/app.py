"""Local NFCT business analytics dashboard."""

import argparse
from contextlib import contextmanager
import csv
from datetime import date, timedelta
import io
import json
import math
from pathlib import Path
from threading import BoundedSemaphore

import duckdb
from flask import Flask, Response, jsonify, request, send_from_directory, stream_with_context
from waitress import serve

from mart import DB_PATH, ROOT


app = Flask(__name__)
app.config.update(MAX_CONTENT_LENGTH=1_048_576, DATABASE=DB_PATH)
slots = BoundedSemaphore(3)

FACETS = {
    "channel": "Channel", "feed": "Source feed", "advertiser": "Advertiser",
    "client_group": "Client group", "product": "Product", "placement_type": "Placement format",
    "raw_type": "Source format", "theme": "Theme", "weekday": "Day of week",
    "daypart": "Daypart", "ownership": "In-house classification", "zone": "Zone", "month": "Month",
}
GROUPS = {**FACETS, "day": "Date", "hour": "Hour"}
PEER_GROUPS = {"Deck channels": ["Aaj Tak", "News18 India", "ABP News", "TV9 Bharatvarsh"]}
STATUS = {
    "all": "cur_rows > 0", "active": "india_rows > 0", "missed": "cur_rows > 0 AND india_rows = 0",
    "retained": "india_rows > 0 AND prev_india_rows > 0",
    "lost": "india_rows = 0 AND cur_rows > 0 AND prev_india_rows > 0",
    "won": "india_rows > 0 AND prev_india_rows = 0 AND prev_rows > 0",
    "new": "india_rows > 0 AND prev_rows = 0",
    "stopped": "cur_rows = 0 AND prev_rows > 0",
}
NEEDS_BASELINE = set(STATUS) - {"all", "active", "missed"}
ORDERS = {
    "market": "airtime DESC, cur_rows DESC, advertiser",
    "india": "india_airtime DESC, india_rows DESC, advertiser",
    "placements": "cur_rows DESC, airtime DESC, advertiser",
    "india_count": "india_rows DESC, india_airtime DESC, advertiser",
    "peer": "peer_airtime DESC, cur_rows DESC, advertiser",
    "share": "share DESC NULLS LAST, airtime DESC, advertiser",
    "share_loss": "share_change ASC NULLS LAST, airtime DESC, advertiser",
    "prior": "prev_airtime DESC, prev_rows DESC, advertiser",
    "name": "advertiser",
}


class QueryError(ValueError):
    pass


@contextmanager
def database():
    with slots, duckdb.connect(str(app.config["DATABASE"]), read_only=True) as conn:
        conn.execute("SET threads = 2")
        conn.execute("SET memory_limit = '1100MB'")
        yield conn


def rows(cursor):
    keys = [column[0] for column in cursor.description]
    return [dict(zip(keys, values)) for values in cursor.fetchall()]


def datespan(conn):
    return conn.execute("SELECT min(day), max(day) FROM coverage").fetchone()


def iso(value):
    return value.isoformat() if value else None


def parse_day(value, default):
    if value in (None, ""):
        return default
    if not isinstance(value, str):
        raise QueryError("Dates must use YYYY-MM-DD.")
    try:
        return date.fromisoformat(value)
    except ValueError as exc:
        raise QueryError("Dates must use YYYY-MM-DD.") from exc


def integer(value, default, low, high, label):
    if value in (None, ""):
        return default
    try:
        parsed = int(str(value))
    except (TypeError, ValueError) as exc:
        raise QueryError(f"Enter a whole number for {label}.") from exc
    if not low <= parsed <= high:
        raise QueryError(f"{label} must be between {low} and {high}.")
    return parsed


def time_minute(value):
    if value in (None, ""):
        return None
    if isinstance(value, str):
        parts = value.split(":")
        if len(parts) == 2 and all(part.isdecimal() and len(part) == 2 for part in parts):
            hour, minute = map(int, parts)
            if 0 <= hour < 24 and 0 <= minute < 60:
                return hour * 60 + minute
    raise QueryError("Use a valid 24-hour time.")


def period(conn, obj):
    low, high = datespan(conn)
    start, end = parse_day(obj.get("from"), low), parse_day(obj.get("to"), high)
    if not (low <= start <= end <= high):
        raise QueryError(f"Choose dates between {low} and {high}, with the earlier date first.")
    compare = obj.get("compare", "none")
    previous = None
    if compare == "previous":
        previous = (start - (end - start) - timedelta(days=1), start - timedelta(days=1))
    elif compare == "year":
        previous = tuple(d.replace(year=d.year-1, day=28 if d.month == 2 and d.day == 29 else d.day)
                         for d in (start, end))
    elif compare == "custom":
        before = parse_day(obj.get("compare_from"), None)
        after = parse_day(obj.get("compare_to"), None)
        if before is None or after is None or not before <= after < start:
            raise QueryError("The comparison dates must form a range ending before the selected period.")
        previous = (before, after)
    elif compare != "none":
        raise QueryError("Choose a supported comparison method.")
    return (start, end), previous


def selections(obj, key):
    selected = obj.get(key, [])
    if not isinstance(selected, list) or len(selected) > 1000 or any(
        not isinstance(item, str) or len(item) > 1500 for item in selected
    ):
        raise QueryError(f"Invalid values for {FACETS.get(key, key)}.")
    return list(dict.fromkeys(selected))


def predicates(obj, skip=None):
    conditions, values = [], []
    for key in FACETS:
        selected = selections(obj, key)
        if key == skip or not selected:
            continue
        if key == "channel" or (key == "feed" and not any(x.lower() in {"india tv", "cn india tv"} for x in selected)):
            conditions.append(f"(india OR {key} IN (SELECT unnest(?)))")
        else:
            conditions.append(f"{key} IN (SELECT unnest(?))")
        values.append(selected)
    start, end = time_minute(obj.get("time_from")), time_minute(obj.get("time_to"))
    if start is not None or end is not None:
        minute = "(datepart('hour', start_at)*60 + datepart('minute', start_at))"
        if start is not None and end is not None and start > end:
            conditions.append(f"({minute} >= ? OR {minute} <= ?)")
            values.extend([start, end])
        else:
            for operator, bound in ((">=", start), ("<=", end)):
                if bound is not None:
                    conditions.append(f"{minute} {operator} ?")
                    values.append(bound)
    low = integer(obj.get("min_seconds"), None, 0, 86399, "Minimum airtime")
    high = integer(obj.get("max_seconds"), None, 0, 86399, "Maximum airtime")
    if low is not None and high is not None and low > high:
        raise QueryError("The maximum airtime must be at least the minimum.")
    for operator, bound in ((">=", low), ("<=", high)):
        if bound is not None:
            conditions.append(f"seconds {operator} ?")
            values.append(bound)
    return (" AND " + " AND ".join(conditions) if conditions else ""), values


def make_selection(conn, obj, placement_detail=False):
    current, previous = period(conn, obj)
    where, params = predicates(obj)
    dates = [("current", current)]
    if previous:
        dates.append(("previous", previous))
    windows = ",".join("(?, ?::DATE, ?::DATE)" for _ in dates)
    args = [item for label, (first, last) in dates for item in (label, first, last)]
    available = rows(conn.execute(f"""
        SELECT label, strftime(first, '%Y-%m-%d') AS first, strftime(last, '%Y-%m-%d') AS last,
               count(DISTINCT coverage.day) AS observed_days, date_diff('day',first,last)+1 AS days,
               count(DISTINCT coverage.day) FILTER (WHERE channel='India TV') AS india_observed_days
        FROM (VALUES {windows}) AS windows(label,first,last)
        LEFT JOIN coverage ON coverage.day BETWEEN first AND last GROUP BY label,first,last
        """, args))
    coverage = {er["label"]: er for er in available}
    # Comparisons use complete periods so source gaps cannot create false sales gains or losses.
    reliable = bool(previous and all(win["observed_days"] == win["days"]
                                     and win["india_observed_days"] == win["days"] for win in available))
    if previous and not reliable:
        windows = "(?, ?::DATE, ?::DATE)"
        args = args[:3]
    columns = "*" if placement_detail else "* EXCLUDE (source_month, source_hour, source_half_hour, source_duration, source_number, column_r, start_text, end_text)"
    # Explicit placeholders keep the same relation usable for every dashboard view.
    conn.execute(f"""
        CREATE TEMP TABLE selected AS
        SELECT facts.{columns}, label AS period
        FROM facts JOIN (VALUES {windows}) AS windows(label,first,last)
          ON facts.day BETWEEN first AND last WHERE TRUE {where}
        """, [*args, *params])
    return current, coverage, reliable


def advertiser_table(conn):
    conn.execute("""
        CREATE TEMP TABLE clients AS
        WITH totals AS (
            SELECT advertiser_key, min(advertiser) AS advertiser, min(client_group) AS client_group,
                   count(*) FILTER (WHERE period='current') AS cur_rows,
                   count(*) FILTER (WHERE period='current' AND india) AS india_rows,
                   count(*) FILTER (WHERE period='previous') AS prev_rows,
                   count(*) FILTER (WHERE period='previous' AND india) AS prev_india_rows,
                   coalesce(sum(seconds) FILTER (WHERE period='current'),0)::BIGINT AS airtime,
                   coalesce(sum(seconds) FILTER (WHERE period='current' AND india),0)::BIGINT AS india_airtime,
                   coalesce(sum(seconds) FILTER (WHERE period='current' AND NOT india),0)::BIGINT AS peer_airtime,
                   coalesce(sum(seconds) FILTER (WHERE period='previous'),0)::BIGINT AS prev_airtime,
                   coalesce(sum(seconds) FILTER (WHERE period='previous' AND india),0)::BIGINT AS prev_india_airtime,
                   count(DISTINCT channel) FILTER (WHERE period='current' AND NOT india) AS peers,
                   strftime(max(day) FILTER (WHERE period='current'),'%Y-%m-%d') AS last_seen,
                   strftime(max(day) FILTER (WHERE india),'%Y-%m-%d') AS last_india
            FROM selected WHERE advertiser_key IS NOT NULL GROUP BY advertiser_key
        ), top_peers AS (
            SELECT advertiser_key, first(channel ORDER BY seconds DESC, placements DESC, channel) AS top_peer
            FROM (
                SELECT advertiser_key, channel, coalesce(sum(seconds),0) AS seconds, count(*) AS placements
                FROM selected WHERE period='current' AND NOT india AND advertiser_key IS NOT NULL GROUP BY 1,2
            ) GROUP BY 1
        ), labelled AS (
            SELECT totals.* EXCLUDE (advertiser_key), top_peer, india_airtime / nullif(airtime,0) AS share,
                   prev_india_airtime / nullif(prev_airtime,0) AS prev_share
            FROM totals LEFT JOIN top_peers USING (advertiser_key)
        )
        SELECT *, share-prev_share AS share_change FROM labelled
        """)


def overview(conn, current, coverage, reliable, obj):
    totals = rows(conn.execute("""
        SELECT period, count(*) AS placements, count(*) FILTER (WHERE india) AS india_placements,
               count(DISTINCT advertiser_key) AS advertisers, count(*) FILTER (WHERE seconds IS NULL) AS unknown_timing,
               count(*) FILTER (WHERE advertiser_key IS NULL) AS unidentified,
               count(*) FILTER (WHERE abs(seconds-recorded_seconds)>=0.01) AS duration_mismatches,
               coalesce(sum(seconds),0)::BIGINT AS airtime, coalesce(sum(seconds) FILTER (WHERE india),0)::BIGINT AS india_airtime
        FROM selected GROUP BY 1
        """))
    stats = {rec["period"]: rec for rec in totals}
    status_counts = rows(conn.execute(
        "SELECT " + ", ".join(f"count(*) FILTER (WHERE {rule}) AS \"{name}\"" for name,rule in STATUS.items()) +
        " FROM clients"
    ))[0]
    if not reliable:
        for name in NEEDS_BASELINE:
            status_counts[name] = None
    basis = obj.get("trend", "auto")
    if basis == "auto":
        basis = "month" if (current[1]-current[0]).days > 62 else "day"
    if not isinstance(basis,str) or basis not in {"day","week","month"}:
        raise QueryError("Choose daily, weekly, or monthly trend.")
    trend = rows(conn.execute(f"""
        SELECT strftime(date_trunc('{basis}',day),'%Y-%m-%d') AS bucket, channel,
               count(*) AS placements, coalesce(sum(seconds),0)::BIGINT AS airtime
        FROM selected WHERE period='current' GROUP BY 1,2 ORDER BY 1,2
        """))
    channels = rows(conn.execute("""
        SELECT channel, count(*) FILTER (WHERE period='current') AS placements,
               count(*) FILTER (WHERE period='previous') AS prev_placements,
               count(DISTINCT advertiser_key) FILTER (WHERE period='current') AS advertisers,
               coalesce(sum(seconds) FILTER (WHERE period='current'),0)::BIGINT AS airtime,
               coalesce(sum(seconds) FILTER (WHERE period='previous'),0)::BIGINT AS prev_airtime
        FROM selected GROUP BY 1 ORDER BY airtime DESC, channel
        """))
    formats = rows(conn.execute("""
        SELECT placement_type AS name, count(*) AS placements, coalesce(sum(seconds),0)::BIGINT AS airtime
        FROM selected WHERE period='current' GROUP BY 1 ORDER BY airtime DESC
        """))
    dayparts = rows(conn.execute("""
        SELECT daypart AS name, count(*) AS placements, coalesce(sum(seconds),0)::BIGINT AS airtime
        FROM selected WHERE period='current' GROUP BY 1 ORDER BY name
        """))
    return {
        "stats":stats, "status":status_counts, "coverage":coverage, "comparison":reliable,
        "trend":trend, "trend_basis":basis, "channels":channels, "formats":formats, "dayparts":dayparts,
    }


def table_query(obj, comparison):
    view = obj.get("view", "advertisers")
    if view == "advertisers":
        status = obj.get("status", "all")
        sort = obj.get("sort", "market")
        if not isinstance(status,str) or not isinstance(sort,str) or status not in STATUS or sort not in ORDERS:
            raise QueryError("Invalid status or sort.")
        where = STATUS[status] if comparison or status not in NEEDS_BASELINE else "FALSE"
        return f"SELECT * FROM clients WHERE {where} ORDER BY {ORDERS[sort]}"
    if view == "explore":
        primary, secondary = obj.get("group", "channel"), obj.get("split", "")
        if (not isinstance(primary,str) or not isinstance(secondary,str) or primary not in GROUPS
                or (secondary and secondary not in GROUPS) or primary==secondary):
            raise QueryError("Choose different dimensions for groups and breakdowns.")
        group_by = f"{primary}, {secondary}" if secondary else primary
        extra = f", {secondary}::VARCHAR AS split" if secondary else ""
        ranking = "placements" if obj.get("metric") == "placements" else "airtime"
        return f"""
            SELECT {primary}::VARCHAR AS name {extra},
                   count(*) FILTER (WHERE period='current') AS placements,
                   coalesce(sum(seconds) FILTER (WHERE period='current'),0)::BIGINT AS airtime,
                   count(DISTINCT advertiser_key) FILTER (WHERE period='current') AS advertisers,
                   coalesce(sum(seconds) FILTER (WHERE india AND period='current'),0)::BIGINT AS india_airtime,
                   coalesce(sum(seconds) FILTER (WHERE period='previous'),0)::BIGINT AS prev_airtime
            FROM selected GROUP BY {group_by} HAVING placements > 0
            ORDER BY {ranking} DESC, name{", split" if secondary else ""}
            """
    if view == "placements":
        return """
            SELECT day::VARCHAR AS date, start_at::VARCHAR AS start, end_at::VARCHAR AS "end",
                   channel, feed, advertiser, client_group, product, placement_type, raw_type, theme,
                   seconds AS airtime_sec, recorded_seconds AS source_duration_sec, ownership, zone,
                   weekday, daypart, source_month, source_hour, source_half_hour, source_number, source_duration, column_r
            FROM selected WHERE period='current' ORDER BY day DESC, start_at DESC NULLS LAST, channel, advertiser, product
            """
    raise QueryError("Unknown dashboard view.")


def inputs():
    data = request.get_json(silent=True)
    if not isinstance(data, dict):
        raise QueryError("Send dashboard filters as a JSON object.")
    return data


@app.before_request
def local_access():
    host = request.host.split(":",1)[0].lower()
    if host not in ("localhost","127.0.0.1") or request.headers.get("Sec-Fetch-Site") == "cross-site":
        return jsonify(error="Open NFCT Dashboard on this computer."), 403


@app.after_request
def headers(response):
    response.headers["X-Content-Type-Options"] = "nosniff"
    response.headers["Referrer-Policy"] = "no-referrer"
    response.headers["X-Frame-Options"] = "DENY"
    response.headers["Content-Security-Policy"] = ("default-src 'self'; script-src 'self'; style-src 'self'; "
                                                   "img-src 'self' data:; base-uri 'none'; frame-ancestors 'none'")
    if request.path.startswith("/api/"):
        response.headers["Cache-Control"] = "no-store"
    return response


@app.errorhandler(QueryError)
def invalid(exc):
    return jsonify(error=str(exc)), 400


@app.errorhandler(duckdb.Error)
def database_error(exc):
    app.logger.error("NFCT database error: %s", exc)
    return jsonify(error="The NFCT data could not be read. Retry after the refresh finishes."), 503


@app.get("/")
def index():
    return send_from_directory(ROOT / "static", "index.html")


@app.get("/chart.js")
def chart():
    return send_from_directory(ROOT / "static" / "vendor", "chart.umd.min.js")


@app.get("/api/metadata")
def metadata():
    with database() as conn:
        first,last = datespan(conn)
        source, update, records = conn.execute("SELECT * FROM dataset").fetchone()
        channels = [rec[0] for rec in conn.execute("SELECT DISTINCT channel FROM coverage ORDER BY 1").fetchall()]
        has_groups = conn.execute("SELECT count(*) > 0 FROM advertiser_map").fetchone()[0]
        return jsonify(first=iso(first), last=iso(last), source=source, updated=update.isoformat(timespec="minutes"),
                       records=records, channels=channels, facets=FACETS, groups=GROUPS, peer_groups=PEER_GROUPS,
                       has_groups=has_groups, has_prior_year=first.year<last.year)


@app.post("/api/options")
def options():
    obj = inputs()
    field, term = obj.get("field"), obj.get("query", "")
    if not isinstance(field, str) or field not in FACETS or not isinstance(term,str) or len(term)>200:
        raise QueryError("Invalid filter search.")
    with database() as conn:
        current, _ = period(conn, obj)
        where, args = predicates(obj, skip=field)
        result = rows(conn.execute(f"""
            SELECT {field} AS value, count(*) AS count
            FROM facts WHERE day BETWEEN ? AND ? {where}
              AND {field} IS NOT NULL AND contains(lower({field}),lower(?))
            GROUP BY 1 ORDER BY count DESC, value LIMIT 201
            """, [*current, *args, term]))
        return jsonify(values=result[:200], more=len(result)>200)


@app.post("/api/overview")
def summary():
    obj = inputs()
    with database() as conn:
        current, coverage, comparable = make_selection(conn,obj)
        advertiser_table(conn)
        return jsonify(overview(conn,current,coverage,comparable,obj))


@app.post("/api/table")
def table():
    obj = inputs()
    limit = integer(obj.get("limit"), 25, 10, 250, "Rows per page")
    page = integer(obj.get("page"), 1, 1, 1_000_000, "Page")
    with database() as conn:
        _, _, comparison = make_selection(conn,obj,placement_detail=obj.get("view")=="placements")
        if obj.get("view","advertisers") == "advertisers":
            advertiser_table(conn)
        sql = table_query(obj,comparison).strip()
        total = conn.execute(f"SELECT count(*) FROM ({sql})").fetchone()[0]
        pages = max(1, math.ceil(total/limit))
        page = min(page,pages)
        if obj.get("view","advertisers") == "advertisers" and not comparison:
            sql = f"SELECT * EXCLUDE (prev_rows,prev_india_rows,prev_airtime,prev_india_airtime,prev_share,share_change) FROM ({sql}) t"
        return jsonify(rows=rows(conn.execute(f"{sql} LIMIT ? OFFSET ?", [limit,(page-1)*limit])),
                       total=total, page=page, pages=pages, comparison=comparison)


def safe_csv(value):
    if isinstance(value, str) and value.lstrip().startswith(("=", "+", "-", "@", "\t", "\r")):
        return "'" + value
    return value


@app.post("/api/export")
def export():
    if request.is_json:
        obj = inputs()
    else:
        try:
            obj = json.loads(request.form.get("filters", ""))
        except ValueError as exc:
            raise QueryError("Invalid export filters.") from exc
        if not isinstance(obj,dict):
            raise QueryError("Invalid export filters.")
    view = obj.get("view","advertisers")
    if view not in ("advertisers","explore","placements"):
        raise QueryError("Unknown export view.")

    @stream_with_context
    def csv_stream():
        with database() as conn:
            _, _, comparison = make_selection(conn,obj,placement_detail=view=="placements")
            if view == "advertisers":
                advertiser_table(conn)
            sql = table_query(obj,comparison)
            if view == "advertisers" and not comparison:
                sql = f"SELECT * EXCLUDE (prev_rows,prev_india_rows,prev_airtime,prev_india_airtime,prev_share,share_change) FROM ({sql}) t"
            result = conn.execute(sql)
            yield "\ufeff"
            out = io.StringIO()
            writer = csv.writer(out)
            writer.writerow([column[0] for column in result.description])
            yield out.getvalue()
            while batch := result.fetchmany(4000):
                out.seek(0)
                out.truncate()
                writer.writerows([safe_csv(value) for value in row] for row in batch)
                yield out.getvalue()

    # Validate filters before starting a streaming HTTP response.
    with database() as conn:
        period(conn,obj)
        predicates(obj)
        table_query(obj,True)
    filename = f"nfct_{view}.csv"
    return Response(csv_stream(), mimetype="text/csv",
                    headers={"Content-Disposition": f'attachment; filename="{filename}"'})


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--db",type=Path,default=DB_PATH)
    parser.add_argument("--port",type=int,default=8835)
    args = parser.parse_args()
    if not args.db.is_file():
        parser.error("NFCT data is missing. Run mart.py or Start-NFCT.ps1 to import it.")
    app.config["DATABASE"] = args.db.resolve()
    print(f"NFCT dashboard at http://127.0.0.1:{args.port}/",flush=True)
    serve(app,host="127.0.0.1",port=args.port,threads=4,channel_timeout=90)


if __name__=="__main__":
    main()
