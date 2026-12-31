"""Map a daily export's calendar onto independent current and comparison windows."""
from collections import defaultdict
from calendar import monthrange
from datetime import date, timedelta
from functools import lru_cache
import re

import duckdb
from flask import abort, g, request


def week_id(value):
    match = re.fullmatch(r"(\d{4})\s*[Ww]\s*(\d{1,2})", (value or "").strip())
    if match and 1 <= int(match[2]) <= 53:
        return f"{match[1]}W{int(match[2]):02d}"
    return ""


@lru_cache(maxsize=4)
def calendar_for(path, revision, scope=None, hidden=(), batches=(), cutoff=None):
    with duckdb.connect(config={"threads": 2}) as db:
        conditions, params = [], [path]
        if scope is not None:
            conditions.append("trim(channel) IN (SELECT unnest(?::VARCHAR[]))")
            params.append(list(scope))
        if batches:
            conditions.append("coalesce(adex_batch,'') NOT IN (SELECT unnest(?::VARCHAR[]))")
            params.append(list(batches))
        where = " WHERE "+" AND ".join(conditions) if conditions else ""
        rows = db.execute("""
            SELECT air_date, year_week, list(DISTINCT trim(channel))
            FROM read_parquet(?)
        """ + where + " GROUP BY 1, 2 ORDER BY 1", params).fetchall()
    days, weeks = build_calendar(((day, week) for day, week, _ in rows), hidden, cutoff)
    # Keep source names in the scoped calendar. Display names and merges can
    # change without a workbook upload, so apply them only at report time.
    channels = defaultdict(set)
    for raw, _, names in rows:
        day = date.fromisoformat(raw)
        if day in days:
            channels[day].update(names)
    return days, weeks, {day: frozenset(names) for day, names in channels.items()}


def build_calendar(rows, hidden=(), cutoff=None):
    """Use a date's known reporting week for blank labels, independent of row order."""
    days = {}
    for raw, code in rows:
        if raw in hidden or (cutoff and raw>cutoff):
            continue
        day = date.fromisoformat(raw)
        week = week_id(code)
        known = days.get(day)
        if known and week and known != week:
            raise ValueError(f"Conflicting week labels for {raw}.")
        days[day] = known or week
    weeks = defaultdict(list)
    for day, week in days.items():
        if week:
            weeks[week].append(day)
    return days, dict(weeks)


def previous(day):
    try:
        return day.replace(year=day.year-1)
    except ValueError:  # 29 February has no prior-year counterpart.
        return None


def span(first, last):
    return [first + timedelta(days=i) for i in range((last-first).days+1)]


def week_label(code):
    return f"W{code[5:]} {code[:4]}"


def day_label(day):
    return day.strftime("%d %b %Y")


class Window:
    def __init__(self, start, end, days, weeks, comparison="yoy", compare_from="", compare_to=""):
        if comparison not in {"yoy", "previous", "custom", "none"}:
            raise ValueError("Unknown comparison mode.")
        self.comparison = comparison
        match_year = comparison == "yoy"
        self.reference = None
        self.units = []
        self.rows = []
        self.complete = True
        if re.fullmatch(r"\d{4}-\d{2}", start):
            self.mode = "monthly"
            month, last = (date.fromisoformat(key+"-01") for key in (start, end))
            lo, hi = min(days), max(days)
            if last < month or month < lo.replace(day=1) or last > hi.replace(day=1):
                raise ValueError("Choose months within the published data.")
            while month <= last:
                end_day = month.replace(day=monthrange(month.year, month.month)[1])
                current = span(max(lo, month), min(hi, end_day))
                prior, old = [], ""
                if match_year:
                    before = previous(month)
                    old = before.isoformat()[:7]
                    old_end = monthrange(before.year, before.month)[1]
                    # A complete February includes leap day in either year.
                    stop = old_end if current[-1] == end_day else min(old_end, current[-1].day)
                    prior = span(before.replace(day=min(current[0].day, old_end)), before.replace(day=stop))
                self.add(month.isoformat()[:7], old, current, prior, month)
                self.complete &= all(day in days for day in current)
                month = end_day + timedelta(days=1)
        elif week_id(start):
            self.mode = "weekly"
            if start not in weeks or end not in weeks or start > end:
                raise ValueError("Choose a valid range of reporting weeks.")
            codes = sorted(code for code in weeks if start <= code <= end)
            for code in codes:
                current = weeks[code]
                if (current[-1]-current[0]).days > 6:
                    raise ValueError("A reporting week spans more than seven days.")
                prior, old = [], ""
                if match_year:
                    old = str(int(code[:4])-1) + code[4:]
                    by_weekday = {d.weekday(): d for d in weeks.get(old, [])}
                    prior = [by_weekday.get(d.weekday()) for d in current]
                self.add(code, old, current, prior, current[-1].replace(day=1))
            if len(self.rows_current) != (weeks[end][-1]-weeks[start][0]).days+1:
                self.complete = False
        else:
            self.mode = "daily"
            if not all(re.fullmatch(r"\d{4}-\d{2}-\d{2}", key) for key in (start, end)):
                raise ValueError("Choose both dates in the same mode.")
            first, last = date.fromisoformat(start), date.fromisoformat(end)
            if first not in days or last not in days or last < first:
                raise ValueError("Choose a valid range of reporting dates.")
            for day in span(first, last):
                before = previous(day) if match_year else None
                self.add(day.isoformat(), before.isoformat() if before else "",
                         [day], [before] if match_year else [], day.replace(day=1))
                if day not in days:
                    self.complete = False
        self.first = self.units[0]["month"]
        self.last = self.units[-1]["month"]
        self.year = int(end[:4])
        current = self.rows_current
        self.available = any(d in days for d in current)
        if match_year:
            prior = self.rows_prior
            matched = self.mode == "monthly" or len(prior) == len(current)
            self.prior_complete = self.complete and matched and all(d in days for d in prior)
            # Ignore interior gaps but never compare a truncated prior year.
            self.prior_available = (self.available and matched and bool(prior)
                                    and min(prior) >= min(days) and max(prior) <= max(days)
                                    and any(d in days for d in prior))
            return

        self.prior_available = self.prior_complete = False
        if comparison == "none":
            return
        if comparison == "previous":
            compare_from = compare_to = ""
            if self.mode == "daily":
                compare_to = (current[0] - timedelta(days=1)).isoformat()
                compare_from = (current[0] - timedelta(days=len(current))).isoformat()
                if not all(date.fromisoformat(d) in days for d in (compare_from, compare_to)):
                    compare_from = compare_to = ""
            elif self.mode == "weekly":
                earlier = sorted(code for code in weeks if code < start)
                if len(earlier) >= len(self.units):
                    compare_from, compare_to = earlier[-len(self.units)], earlier[-1]
            else:
                offset = self.first.year * 12 + self.first.month - 1 - len(self.units)
                before = date(offset // 12, offset % 12 + 1, 1)
                if before >= min(days).replace(day=1):
                    compare_from = before.isoformat()[:7]
                    compare_to = (self.first - timedelta(days=1)).isoformat()[:7]
            if not compare_from or not compare_to:
                return
        elif not compare_from or not compare_to:
            raise ValueError("Select a comparison range.")

        # Construct only the selected dates. A custom comparison never needs
        # the previous year of either selection.
        ref = Window(compare_from, compare_to, days, weeks, "none")
        if ref.mode != self.mode:
            raise ValueError("Use the same date grouping for both ranges.")
        self.reference = ref
        self.prior_available = ref.available and self.available
        self.prior_complete = ref.complete and self.complete
        # Keep actual dates and month buckets. Align trend points by position.
        self.rows.extend((day, 1, i, month) for day, _, i, month in ref.rows)
        for i, unit in enumerate(ref.units):
            if i == len(self.units):
                self.units.append(dict(key="", month=None, counts=(0, 0)))
            target = self.units[i]
            target.update(old=unit["key"], counts=(target["counts"][0], unit["counts"][0]))

    def comparison_months(self, current):
        if self.comparison == "yoy":
            return [previous(month) for month in current]
        return sorted({month for _, side, _, month in self.rows if side})

    @property
    def rows_current(self):
        return [r[0] for r in self.rows if not r[1]]

    @property
    def rows_prior(self):
        return [r[0] for r in self.rows if r[1]]

    def add(self, key, old_key, current, prior, month):
        index = len(self.units)
        self.units.append(dict(key=key, old=old_key, month=month, counts=(len(current), len(prior))))
        for side, dates in enumerate((current, prior)):
            for d in dates:
                if d:
                    self.rows.append((d, side, index, previous(month) if side else month))

    def label(self, prior=False):
        if prior and self.comparison != "yoy":
            return self.reference.label() if self.reference else ""
        dates = self.rows_prior if prior else self.rows_current
        if self.mode == "monthly" and dates:
            if dates[0].day == 1 and dates[-1].day == monthrange(dates[-1].year, dates[-1].month)[1]:
                return " – ".join(dict.fromkeys(d.strftime("%b %Y") for d in (dates[0], dates[-1])))
            return " – ".join(dict.fromkeys(map(day_label, (dates[0], dates[-1]))))
        if self.mode == "weekly":
            field = "old" if prior else "key"
            codes = [week_label(unit[field]) for unit in (self.units[0], next(u for u in reversed(self.units) if u["key"]))]
            label = " – ".join(dict.fromkeys(codes))
            if len(dates) != len(self.rows_current):
                return label
            return label + " (" + " – ".join(dict.fromkeys(map(day_label, (dates[0], dates[-1])))) + ")"
        if not dates or len(dates) != len(self.rows_current):
            return "No equivalent dates"
        return " – ".join(dict.fromkeys(map(day_label, (dates[0], dates[-1]))))

    def install(self, db, both):
        side = int(request.args.get("comparison_side") == "prior")
        rows = [r for r in self.rows if both or r[1] == side]
        self.install_rows(db, rows)

    def coverage(self, channels_by_day, aliases, focus):
        """Count each reporting channel once per day, before dashboard filters."""
        points = defaultdict(int)
        counts = defaultdict(lambda: [0, 0])
        for day, side, index, _ in self.rows:
            names = channels_by_day.get(day, ())
            if aliases:
                names = {aliases.get(name, name) for name in names}
            if focus in names:
                points[side, index] += 1
            for name in names:
                counts[name][side] += 1
        return dict(points), dict(counts)

    @staticmethod
    def install_rows(db, rows):
        db.execute("""CREATE TEMP TABLE selected_dates AS SELECT unnest(?::VARCHAR[]) AS air_date,
                   unnest(?::INTEGER[]) AS period_side, unnest(?::INTEGER[]) AS point_index,
                   unnest(?::DATE[]) AS bucket""", [[r[0].isoformat() for r in rows],
                   [r[1] for r in rows], [r[2] for r in rows], [r[3] for r in rows]])
        db.execute("""CREATE TEMP MACRO report_rows(src) AS TABLE
                   SELECT raw.* REPLACE (selected_dates.bucket AS report_month), raw.report_month AS actual_month,
                          period_side, point_index
                   FROM permitted_rows(src) raw JOIN selected_dates USING(air_date)""")


def yearly_dates(window, days, weeks):
    """Project the last selected year's dates once onto each reporting year.

    Ordinary YoY windows can contain the same spot on both sides. Yearly
    tables and their drill-downs instead need one row per source date.
    """
    anchor = [unit for unit in window.units if int(unit["key"][:4]) == window.year]
    first_year = int(window.units[0]["key"][:4]) - 1
    first, last = window.rows_current[0], window.rows_current[-1]
    rows, periods = [], {}
    for year in range(first_year, window.year + 1):
        dates = {}
        matched = True
        for i, unit in enumerate(anchor):
            key = str(year) + unit["key"][4:]
            if window.mode == "weekly":
                weekdays = {day.weekday() for day in weeks[unit["key"]]}
                selected = [day for day in weeks.get(key, ()) if day.weekday() in weekdays]
                matched &= len(selected) == len(weekdays)
                # Weeks are assigned to their ending month in the reporting year.
                bucket = unit["month"].replace(year=year)
                dates.update((day, bucket) for day in selected)
            elif window.mode == "daily":
                if key.endswith("-02-29") and monthrange(year, 2)[1] != 29:
                    matched = False
                    continue
                day = date.fromisoformat(key)
                dates[day] = day.replace(day=1)
            else:
                month = unit["month"].replace(year=year)
                length = monthrange(year, month.month)[1]
                start = first.day if i == 0 and first.year == window.year else 1
                stop = length
                if i == len(anchor)-1 and last.day != monthrange(last.year, last.month)[1]:
                    stop = min(length, last.day)
                for n in range(start, stop + 1):
                    dates[month.replace(day=n)] = month
        actual = [day for day in dates if day in days]
        if not actual:
            continue
        periods[year] = {"from": min(dates).isoformat(), "to": max(dates).isoformat(),
                         "expected": len({unit["month"] for unit in anchor}),
                         "covered": len({dates[day] for day in actual}),
                         "aligned": matched and len(actual) == len(dates)}
        rows.extend((day, 0, 0, dates[day]) for day in actual)
    return rows, periods


def report_calendar(snapshot):
    stat = snapshot.stat()
    return calendar_for(str(snapshot),(stat.st_mtime_ns,stat.st_size,stat.st_ino),g.get("channel_scope"),
                        g.get("hidden_days",()),g.get("hidden_batches",()),g.get("cutoff"))


def select_window(snapshot):
    start, end = request.args.get("from", ""), request.args.get("to", "")
    if request.endpoint in {"months", "revision"}:
        return
    yearly = (request.endpoint == "yearly_overview"
              or (request.endpoint == "zone_channels" and request.args.get("years") == "1")
              or (request.endpoint in {"channel_clients", "advertiser_channels", "zone_advertisers"}
                  and request.args.get("report_year")))
    # In the daily preview, sales tables follow the same published window as the briefing.
    # An explicit deck/custom comparison still owns its own month boundaries.
    default_window = (request.endpoint in {"briefing", "sales_analysis", "sales_opportunities"}
                      or (request.endpoint == "sales_growth" and request.view_args.get("section") == "movement"))
    if request.endpoint == "sales_opportunities" and (
            request.args.get("sales_from") or request.args.get("sales_mode") == "deck"
            or request.args.get("sales_reference") in {"previous","custom"}):
        default_window = False
    if not start and not end and not yearly and not default_window and not request.args.get("comparison_side"):
        return
    try:
        days, weeks, g.channels_by_day = report_calendar(snapshot)
        if not days:
            abort(403, "No data for your assigned channels.")
        if not start and not end:
            start = (min(days) if yearly else max(min(days), max(days).replace(month=1, day=1))).isoformat()[:7]
            end = max(days).isoformat()[:7]
        elif not start or not end:
            start = start or min(days).isoformat()[:7]
            end = end or max(days).isoformat()[:7]
        comparison = "yoy" if yearly else request.args.get("compare", "yoy")
        window = Window(start, end, days, weeks, comparison,
                        request.args.get("compare_from", "") if comparison == "custom" else "",
                        request.args.get("compare_to", "") if comparison == "custom" else "")
        if yearly:
            g.year_rows, g.year_periods = yearly_dates(window, days, weeks)
    except ValueError as error:
        abort(400, str(error))
    g.window = window
    # The monthly reports still group the selected observations by month.
    prior = request.args.get("comparison_side") == "prior"
    args = request.args.copy()
    selected = window.reference if prior and window.reference else window
    for key, month in (("from", selected.first), ("to", selected.last)):
        args[key] = (previous(month) if prior and not window.reference else month).isoformat()[:7]
    request.args = args


def report_db():
    db = duckdb.connect(config={"threads": 2})
    conditions = []
    if g.get("hidden_batches"):
        db.execute("CREATE TEMP TABLE hidden_batches AS SELECT unnest(?::VARCHAR[]) AS batch", [list(g.hidden_batches)])
        conditions.append("coalesce(raw.adex_batch,'') NOT IN (SELECT batch FROM hidden_batches)")
    if g.get("cutoff"):
        db.execute("SET VARIABLE cutoff = ?",[g.cutoff])
        conditions.append("raw.air_date <= getvariable('cutoff')")
    if g.get("channel_scope") is not None:
        db.execute("CREATE TEMP TABLE grants AS SELECT unnest(?::VARCHAR[]) AS name", [list(g.channel_scope)])
        conditions.append("trim(raw.channel) IN (SELECT name FROM grants)")
    if g.get("hidden_days"):
        db.execute("CREATE TEMP TABLE hidden_days AS SELECT unnest(?::VARCHAR[]) AS day", [list(g.hidden_days)])
        conditions.append("raw.air_date NOT IN (SELECT day FROM hidden_days)")
    restriction = " WHERE "+" AND ".join(conditions) if conditions else ""
    join, replacement = "", ""
    if g.get("channel_names"):
        db.execute("""CREATE TEMP TABLE reporting_names AS SELECT unnest(?::VARCHAR[]) AS source_name,
                   unnest(?::VARCHAR[]) AS display_name""", [list(g.channel_names),list(g.channel_names.values())])
        join = " LEFT JOIN reporting_names ON trim(raw.channel)=source_name"
        replacement = " REPLACE (coalesce(display_name,raw.channel) AS channel)"
    db.execute("CREATE TEMP MACRO permitted_rows(src) AS TABLE SELECT raw.*" + replacement +
               ",trim(raw.channel) AS original_channel FROM read_parquet(src) raw" + join + restriction)
    if not g.get("window"):
        db.execute("""CREATE TEMP MACRO report_rows(src) AS TABLE
                      SELECT *, report_month AS actual_month, NULL::INT AS period_side FROM permitted_rows(src)""")
    elif "year_rows" in g:
        Window.install_rows(db, g.year_rows)
    else:
        both = (request.endpoint in {"briefing", "sales_opportunities", "sales_analysis"}
                or (request.view_args or {}).get("section") == "movement")
        g.window.install(db, both)
    return db
