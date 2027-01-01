"""Share only exact matches of authorised India TV histories with the local worker."""
import hashlib
from collections import defaultdict
from datetime import timedelta
from datetime import date
import json
from pathlib import Path
import os
import tempfile

from .sales_predictions import DIMENSIONS, HORIZONS

VERSION = "india-tv-v1"


def daily_rows(db, source, field, match, args, snapshot, cutoff):
    if field not in DIMENSIONS or source not in ("permitted_rows", "read_parquet"):
        raise ValueError("Unknown forecast source")
    return db.execute(f"""
        WITH daily AS (
            SELECT air_date::DATE AS day_key,
                   CASE WHEN ({match}) AND lower(trim({field})) NOT IN
                    ('', '-', 'na', 'n.a', 'n.a.', 'n/a', '#n/a', 'unknown', 'null')
                   THEN trim({field}) END AS label, airtime
            FROM {source}(?)
            WHERE trim(channel) = 'India TV' AND air_date <= ?
        )
        SELECT day_key, label, sum(airtime) FROM daily
        GROUP BY day_key, label ORDER BY day_key, label NULLS LAST
    """, [*args, str(snapshot), cutoff.isoformat()]).fetchall()


def history_id(rows):
    # A null label supplies the day marker only. Never train on the excluded volume.
    encoded = json.dumps([(d.isoformat(), name, value if name else None)
                          for d, name, value in rows], separators=(",", ":"))
    return hashlib.sha256(encoded.encode()).hexdigest()


def location(snapshot, field, width, cutoff, identity):
    if field not in DIMENSIONS or width not in HORIZONS:
        raise ValueError("Invalid forecast key")
    return Path(snapshot).parent / "forecasts" / VERSION / f"{field}-{width}" / f"{cutoff}-{identity}.json"


def save(path, report):
    path.parent.mkdir(parents=True, exist_ok=True)
    content = json.dumps(report, allow_nan=False, separators=(",", ":")).encode()
    tmp = None
    try:
        with tempfile.NamedTemporaryFile(dir=path.parent, suffix=".partial", delete=False) as stream:
            tmp = Path(stream.name)
            stream.write(content)
        os.replace(tmp, path)
    finally:
        if tmp is not None:
            tmp.unlink(missing_ok=True)


def lookup(snapshot, field, width, cutoff, rows):
    if not rows:
        return None
    path = location(snapshot, field, width, cutoff, history_id(rows))
    try:
        report = json.loads(path.read_bytes())
        if report["cutoff"] == cutoff.isoformat() and report["width"] == width and report["rows"]:
            return report
    except (OSError, ValueError, KeyError, TypeError):
        pass
    return None


def settled(snapshot, field, width, cutoff, rows):
    """Score the latest previously saved outlook once its whole window is available."""
    folder = location(snapshot, field, width, cutoff, "").parent
    days = {r[0] for r in rows}
    previous = {p.name[:10] for p in folder.glob("????-??-??-*.json")}
    for stamp in sorted(previous, reverse=True):
        try:
            then = date.fromisoformat(stamp)
        except ValueError:
            continue
        end = then+timedelta(days=width)
        if end>cutoff or any(then+timedelta(days=i) not in days for i in range(1,width+1)):
            continue
        # Changed or hidden history invalidates previous predictions for this comparison.
        past = lookup(snapshot, field, width, then, [r for r in rows if r[0]<=then])
        if not past:
            continue
        totals = defaultdict(float)
        for day, name, seconds in rows:
            if then < day <= end and name and seconds and seconds>0:
                totals[name.casefold()] += seconds
        cases = changed = correct = error = volume = 0
        for row in past["rows"]:
            if row["estimate"] is None:
                continue
            actual = round(totals[row["name"].casefold()])
            cases += 1
            volume += actual
            error += abs(row["estimate"]-actual)
            if actual != row["current"]:
                changed += 1
                guess = max(("same","up","down"), key=row.get)
                correct += guess == ("up" if actual>row["current"] else "down")
        if cases:
            return dict(start=past["start"], end=past["end"], method=past.get("model",{}).get("method","Historical"),
                        cases=cases, changed=changed, correct=correct,
                        wape=round(100*error/volume,1) if volume else None)
    return None


def winback(db, snapshot, cutoff, width, match, args, channels):
    """Observed peer activity outside the model's 90-day India TV population."""
    since = cutoff - timedelta(days=89)
    first = cutoff - timedelta(days=width-1)
    if channels and "India TV" not in channels:
        return dict(message="Include India TV and at least two competitors in the channel filter.")
    coverage = dict(db.execute("""
        SELECT trim(channel), count(DISTINCT air_date) FILTER (
            WHERE trim(channel) = 'India TV' OR air_date >= ?)
        FROM permitted_rows(?) WHERE air_date BETWEEN ? AND ? GROUP BY 1
    """, [first.isoformat(), str(snapshot), since.isoformat(), cutoff.isoformat()]).fetchall())
    if coverage.get("India TV") != 90:
        return dict(message="Win-back needs 90 complete reporting days for India TV to verify inactivity.")
    peers = sorted(name for name, days in coverage.items()
                   if days == width and name and name != "India TV" and (not channels or name in channels))
    if len(peers) < 2:
        return dict(message="Select at least two competitors with complete reports for this period.")
    # Keep the full permitted India TV history for last-seen dates, even for
    # names absent from the forecast. Never inspect later uploads beyond cutoff.
    results = db.execute(f"""
        WITH ads AS (
            SELECT upper(trim(advertiser)) AS buyer, trim(channel) AS station,
                   air_date::DATE AS day_key, airtime
            FROM permitted_rows(?)
            WHERE air_date <= ? AND airtime > 0 AND ({match})
              AND (trim(channel) = 'India TV' OR
                   (air_date >= ? AND trim(channel) IN (SELECT unnest(?))))
              AND upper(trim(advertiser)) NOT IN
                  ('', '-', 'NA', 'N.A', 'N.A.', 'N/A', '#N/A', 'UNKNOWN', 'NULL', 'UNASSIGNED')
        ), prior AS (
            SELECT buyer, max(day_key) AS last_seen FROM ads
            WHERE station = 'India TV' GROUP BY buyer
        ), activity AS (
            SELECT buyer, station, sum(airtime) AS seconds FROM ads
            WHERE station <> 'India TV' GROUP BY buyer, station
        )
        SELECT buyer, last_seen, station, seconds
        FROM activity LEFT JOIN prior USING (buyer)
        WHERE last_seen IS NULL OR last_seen < ?
        QUALIFY count(*) OVER (PARTITION BY buyer) >= 2
        ORDER BY buyer, seconds DESC, station
    """, [str(snapshot), cutoff.isoformat(), *args, first.isoformat(), peers, since]).fetchall()
    leads = {}
    for name, last, station, seconds in results:
        row = leads.setdefault(name, dict(name=name, last=last.isoformat() if last else None,
                                          volume=0, channels={}))
        row["channels"][station] = round(seconds)
        row["volume"] += round(seconds)
    return dict(start=first.isoformat(), since=since.isoformat(), peers=peers,
                rows=sorted(leads.values(), key=lambda r: -r["volume"]))


def add_context(db, snapshot, field, cutoff, width, match, args, channels, report):
    """Context only. Compare the same permitted peers with full reports on both sides."""
    if field not in DIMENSIONS or (channels and set(channels) <= {"India TV"}):
        return
    first = cutoff - timedelta(days=2*width-1)
    other = db.execute(f"""
        WITH activity AS (
            SELECT trim(channel) AS peer, air_date::DATE AS day,
                   CASE WHEN {match} THEN trim({field}) END AS label, airtime
            FROM permitted_rows(?)
            WHERE trim(channel) <> 'India TV' AND air_date BETWEEN ? AND ?
        ), covered AS (
            SELECT peer FROM activity GROUP BY peer HAVING count(DISTINCT day) = ?
        )
        SELECT peer, label, sum(airtime) FILTER (WHERE day < ?),
               sum(airtime) FILTER (WHERE day >= ?)
        FROM activity JOIN covered USING(peer) GROUP BY peer, label
    """, [*args, str(snapshot), first.isoformat(), cutoff.isoformat(),
          2*width, first+timedelta(days=width), first+timedelta(days=width)]).fetchall()
    names = set()
    amounts = defaultdict(lambda: [0., 0.])
    for peer, label, previous, current in other:
        if channels and peer not in channels:
            continue
        names.add(peer)
        if label:
            pair = amounts[label.casefold()]
            pair[0] += previous or 0.
            pair[1] += current or 0.
    if names:
        report["peers"] = sorted(names)
        for row in report["rows"]:
            row["context"] = list(map(round, amounts[row["name"].casefold()]))
