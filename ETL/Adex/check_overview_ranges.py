"""Read-only reconciliation of the local 8850 publication against Overview.

Run explicitly with python check_overview_ranges.py. Uses a disposable account
and snapshot, with independent date selection and aggregation from the raw rows.
"""
from collections import Counter, defaultdict
from datetime import date, timedelta
from shutil import copyfile
import json

import duckdb

from check_admin_control import AdminChecks
from local_preview import ROOT, SECTIONS


CHANNELS = ["India TV", "Aaj Tak", "News18 India", "ABP News", "TV9 Bharatvarsh"]


def audit_year_tables(client, db, calendar):
    """Reconcile yearly channel and zone tables against the dates shown on each table."""
    days = sorted(calendar)
    weeks = sorted(set(calendar.values()) - {""})
    ranges = [{}, {"from": days[0][:7], "to": days[-1][:7]},
              {"from": days[-18:][0], "to": days[-1]}]
    if weeks:
        ranges.append({"from": weeks[-2:][0], "to": weeks[-1]})
    checked = 0
    for filters in ({}, {"inhouse": "#N/A"}, {"channel": CHANNELS[:3]}):
        for bounds in ranges:
            params = {**filters, **bounds}
            yearly = client.get("/Adex/api/yearly-overview", query_string=params).json["years"]
            zones = client.get("/Adex/api/zone-channels", query_string={**params, "years": 1}).json
            assert [y["year"] for y in yearly] == [y["year"] for y in zones["years"]], params
            for report, zone in zip(yearly, zones["years"]):
                assert (report["from"], report["to"]) == (zone["from"], zone["to"])
                conditions = ["air_date BETWEEN ? AND ?", "nullif(trim(channel),'') IS NOT NULL"]
                values = [report["from"], report["to"]]
                if "channel" in filters:
                    conditions.append("trim(channel) IN (SELECT unnest(?::VARCHAR[]))")
                    values.append(filters["channel"])
                if "inhouse" in filters:
                    conditions.append("inhouse=?")
                    values.append(filters["inhouse"])
                sql = "SELECT trim(channel), sum(airtime) FROM raw WHERE " + " AND ".join(conditions)
                raw = Counter(dict(db.execute(sql + " GROUP BY 1", values).fetchall()))
                channels = Counter({row["channel"]: row["fct_seconds"] for row in report["channels"]})
                zoned = Counter({name: sum(z["cells"][i]["seconds"] for z in zone["zones"])
                                 for i, name in enumerate(zones["channels"])})
                assert raw == channels == zoned, (params, report["year"])
                checked += len(channels)
    assert checked, "No yearly data checked"
    print(checked, "yearly totals matched channel tables, zones and source rows")


def audit_comparisons(client, db, calendar):
    """Verify actual selections independently of Window and its bucket mapping."""
    keys = (lambda day: day, lambda day: day[:7], calendar.get)
    checked = 0
    for key in keys:
        units = sorted({key(day) for day in calendar if key(day)})
        if len(units) < 5:
            continue
        for mode, a, b in [("previous", -4, -3), ("custom", -5, -2), ("custom", -1, -1),
                           ("custom", -2, -1), ("custom", 0, 1)]:
            current, prior = (units[-2], units[-1]), (units[a], units[b])
            params = {"_section":"overview", "impact":"1", "channel":CHANNELS, "inhouse":"#N/A",
                      "from":current[0], "to":current[1], "compare":mode}
            if mode == "custom":
                params.update(compare_from=prior[0], compare_to=prior[1])
            response = client.get("/Adex/api/briefing", query_string=params)
            assert response.status_code == 200, params
            result = response.json
            for i, bounds in enumerate([current, prior]):
                days = [d for d in calendar if key(d) and bounds[0] <= key(d) <= bounds[1]]
                totals = dict(db.execute("""SELECT channel,sum(airtime) FROM selected
                    WHERE air_date IN (SELECT unnest(?::VARCHAR[])) GROUP BY 1""", [days]).fetchall())
                assert {r[0]:r[i+1] for r in result["channels"] if r[i+1]} == totals, (params, i)
                side = ("current","prior")[i]
                assert sum(p[side] or 0 for p in result["points"]) == totals.get("India TV",0)
                id_field = "priorId" if i else "id"
                assert [p[id_field] for p in result["points"] if p[id_field]] == sorted({key(d) for d in days})
                assert all(p[side] is None for p in result["points"] if not p[id_field])
                drill = client.get("/Adex/api/report", query_string=dict(params, comparison_side=side))
                assert drill.json["market_seconds"] == sum(totals.values()), (params, side)
                assert sum(r[i+1] or 0 for r in result["zones"]) == totals.get("India TV",0)
                checked += 1
    print(checked, "comparison sides reconciled against published rows")


def audit(client, path):
    with duckdb.connect(config={"threads": 3}) as db:
        db.read_parquet(str(path)).create_view("raw")
        rows = db.execute("""
            SELECT air_date, replace(year_week,' ','') FROM raw GROUP BY 1,2 ORDER BY 1
        """).fetchall()
        calendar = {d: w[:5]+w[5:].zfill(2) for d,w in rows}
        assert len(rows) == len(calendar)
        assert client.get("/Adex/api/months").json["calendar"] == calendar
        db.execute("""CREATE TEMP TABLE selected AS SELECT air_date, channel, airtime,
                    lower(trim(advertiser)) buyer FROM raw
                    WHERE channel IN (SELECT unnest(?)) AND inhouse='#N/A'""", [CHANNELS])
        daily = dict(db.execute("""SELECT air_date, sum(airtime) FROM selected
                                  WHERE channel='India TV' GROUP BY 1""").fetchall())
        recorded = {d for d, in db.execute(
            "SELECT DISTINCT air_date FROM raw WHERE channel='India TV'").fetchall()}
        keys = {"daily":lambda d:d, "monthly":lambda d:d[:7], "weekly":calendar.get}
        batches = []
        for mode, key in keys.items():
            groups = defaultdict(list)
            for day in calendar:
                groups[key(day)].append(day)
            periods = list(groups)
            print(mode, len(periods), "periods", periods[0], periods[-1])
            batches.append((mode, periods[0], periods[-1], groups))
            for year in sorted({p[:4] for p in periods}):
                part = [p for p in periods if p.startswith(year)]
                batches.append((mode, part[0], part[-1], groups))
            for n in (1, 3, 7, 12, 30):
                batches.append((mode, periods[-n], periods[-1], groups))
            for a,b in {"weekly":[("2025W01","2025W01"),("2025W52","2026W01")],
                        "daily":[("2024-02-29","2024-02-29"),("2025-05-10","2025-05-10"),
                                 ("2026-05-10","2026-05-10"),("2025-05-07","2025-05-07"),
                                 ("2025-12-30","2026-01-03"),("2026-01-01","2026-12-18")],
                        "monthly":[("2025-02","2025-02"),("2025-12","2026-01")]}[mode]:
                if a in groups and b in groups:
                    batches.append((mode,a,b,groups))
        checked = 0
        for mode, start, end, groups in batches:
            params = {"_section":"overview","impact":"1","channel":CHANNELS,
                      "inhouse":"#N/A","from":start,"to":end}
            response = client.get("/Adex/api/briefing", query_string=params)
            assert response.status_code == 200, (start,end,response.status_code)
            result = response.json
            points = result["points"]
            ids = [k for k in groups if start <= k <= end]
            assert [p["id"] for p in points] == ids
            sides = [[],[]]
            for point in points:
                k = point["id"]
                cur = groups[k]
                old = groups.get(str(int(k[:4])-1)+k[4:], [])
                if mode == "weekly":
                    weekdays = {date.fromisoformat(d).weekday() for d in cur}
                    old = [d for d in old if date.fromisoformat(d).weekday() in weekdays]
                elif mode == "monthly":
                    if (date.fromisoformat(cur[-1])+timedelta(days=1)).day != 1:
                        old = [d for d in old if d[-2:] <= cur[-1][-2:]]
                    old = [d for d in old if d[-2:] >= cur[0][-2:]]
                for i, (key, days) in enumerate((("current",cur),("prior",old))):
                    sides[i].extend(days)
                    total = sum(daily.get(d,0) for d in days) if recorded.intersection(days) else None
                    assert point[key] == total, (start,end,k,key,point[key],total)
                    assert point["recorded"][i] == len(recorded.intersection(days))
                    checked += 1
            for i, days in enumerate(sides):
                assert len(set(days)) == len(days)
                totals = dict(db.execute("""SELECT channel,sum(airtime) FROM selected
                    WHERE air_date IN (SELECT unnest(?::VARCHAR[])) GROUP BY 1""", [days]).fetchall())
                assert {r[0]:r[i+1] for r in result["channels"] if r[i+1]} == totals, (start,end,i)
                clients = dict(db.execute("""SELECT buyer,sum(airtime) FROM selected
                    WHERE channel='India TV' AND air_date IN (SELECT unnest(?::VARCHAR[]))
                    AND buyer NOT IN ('','-','na','n.a','n/a','#n/a','unknown','null') GROUP BY 1""",
                    [days]).fetchall())
                assert {r[0].lower():r[i+1] for r in result["clients"] if r[i+1]} == clients, (start,end,i)
                assert sum(r[i+1] or 0 for r in result["zones"]) == totals.get("India TV",0)
                for channel in CHANNELS[1:]:
                    peer = [r for r in result["impact"]["peers"] if r[0] == channel]
                    assert sum(r[4-i] for r in peer) == totals.get(channel,0), (start,end,i,channel)
                    assert all(r[5] == r[4]-r[3] for r in peer)
                if mode=="monthly" and end==max(groups) and len(ids)==12:
                    print(start,end,["current","prior"][i],totals,len(clients))
        print(len(batches),"ranges,",checked,"heatmap values including nulls reconciled")
        # Check every current point for every station. Source absence is NULL,
        # while dates with rows but no matching Inhouse entries are zero.
        actual = db.execute("""SELECT channel, air_date,
            coalesce(sum(airtime) FILTER (WHERE inhouse='#N/A'),0)
            FROM raw GROUP BY 1,2""").fetchall()
        stations = sorted({r[0] for r in actual})
        count = 0
        for mode, key in keys.items():
            expected = defaultdict(int)
            for station, day, seconds in actual:
                expected[station,key(day)] += seconds
            ids = sorted({k for _,k in expected})
            for station in stations:
                params = {"_section":"overview","channel":station,"inhouse":"#N/A",
                          "from":ids[0],"to":ids[-1]}
                report = client.get("/Adex/api/briefing",query_string=params).json
                assert report["focus"] == station and report["grain"] == mode
                assert [(p["id"],p["current"]) for p in report["points"]] == [
                    (k,expected.get((station,k))) for k in ids], (mode,station)
                count += len(ids)
        print(len(stations),"channels,",count,"individual current points reconciled")
        audit_comparisons(client, db, calendar)
        audit_year_tables(client, db, calendar)


if __name__ == "__main__":
    f = AdminChecks()
    try:
        f.setUp()
        f.enabled.write_text(json.dumps(list(SECTIONS)))
        for name in ["history.json", "adex.parquet"]:
            copyfile(ROOT / "instance" / "preview" / name, f.path / name)
        f.control.uploads.__init__(f.path)
        audit(f.admin, f.path / "adex.parquet")
    finally:
        f.doCleanups()
