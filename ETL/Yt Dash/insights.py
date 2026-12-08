"""On-demand analytics for the YouTube dashboard tabs."""

from collections import defaultdict
from datetime import date, datetime, time, timedelta
from statistics import median
from threading import Lock

from archive import LABELS, POLL_ERRORS, chart_band, minute_measurements, read_report_days


TABS = {
    "compare": "Same-time comparison",
    "changes": "Rises and drops",
    "health": "Collector health",
}
WINDOWS = (5, 15, 60)


def minute_text(stamp):
    return stamp.isoformat(timespec="minutes") if stamp is not None else None


def days_between(start, end):
    return (start + timedelta(days=i) for i in range((end - start).days + 1))


def format_minute(index):
    return f"{index // 60:02d}:{index % 60:02d}"


def minute_parts(index):
    return date.fromordinal(index // 1440).isoformat(), format_minute(index % 1440)


class Day:
    def __init__(self, samples, labels, errors, end_minute, start_minute=0):
        self.samples = samples
        self.labels = labels
        self.errors = errors
        self.start_minute = start_minute
        self.end_minute = end_minute
        self.channels = defaultdict(dict)
        self.videos = defaultdict(dict)
        self.video_peaks = {}
        self.titles = {}
        self.health = defaultdict(lambda: {
            "sample_minutes": set(), "no_live_minutes": set(), "error_minutes": set(), "latest": None,
        })
        scoped = [row for row in samples if start_minute <= row[0].hour * 60 + row[0].minute <= end_minute]
        for stamp, channel, video, title, count, status in scoped:
            index = stamp.hour * 60 + stamp.minute
            health = self.health[channel]
            health["sample_minutes"].add(index)
            health["latest"] = stamp
            if status in POLL_ERRORS:
                health["error_minutes"].add(index)
            if video:
                key = channel, video
                if title:
                    self.titles[key] = title
                if status == "is_live":
                    peak = self.video_peaks.setdefault(key, None)
                    if count is not None and (peak is None or count > peak[0]):
                        self.video_peaks[key] = count, stamp
        for minute, channel, _reported, complete, measured, inactive in minute_measurements(scoped):
            index = minute.hour * 60 + minute.minute
            for video, count in measured.items():
                self.videos[channel, video][index] = count
            if complete is not None:
                self.channels[channel][index] = complete
            if inactive:
                self.health[channel]["no_live_minutes"].add(index)

    def combined(self, keys):
        if not keys:
            return {}
        series = [self.channels.get(key, {}) for key in keys]
        smallest = min(series, key=len)
        return {
            i: sum(values[i] for values in series)
            for i in smallest if all(i in values for values in series)
        }


class Insights:
    def __init__(self, archive):
        self.archive = archive
        self.lock = Lock()
        self.cache = {}

    def get_day(self, day, now, available, selected, start_minute=0, end_minute=1439):
        if day == now.date():
            end_minute = min(end_minute, now.hour * 60 + now.minute)
        if day not in available:
            return Day([], {}, 0, end_minute, start_minute)
        rows, names, errors = self.archive.day(day, selected)
        key = day, frozenset(selected)
        with self.lock:
            cached = self.cache.get(key)
            if (cached is None or cached.samples is not rows
                    or cached.end_minute != end_minute or cached.start_minute != start_minute):
                cached = Day(rows, names, errors, end_minute, start_minute)
                if len(self.cache) >= 40 and key not in self.cache:
                    self.cache.pop(next(iter(self.cache)))
                self.cache[key] = cached
            return cached

    def report(self, tab, start, end, selected, now, params, *, time_band=(0, 1439), progress=None):
        available = set(self.archive.dates())
        requested = [end] if tab in {"compare", "share"} else list(days_between(start, end))
        history = list(days_between(end - timedelta(days=7), end - timedelta(days=1))) if tab == "compare" else []
        scope = selected
        if tab == "videos":
            channel = params["video_channel"]
            if channel and (not selected or channel in selected):
                scope = (channel,)
        dates = history + requested
        readings = read_report_days(
            self.archive, dates,
            lambda day: self.get_day(day, now, available, scope,
                                     time_band[0] if day == start and day >= requested[0] else 0,
                                     time_band[1] if day == end else 1439),
            progress,
        )
        data = dict(zip(dates, readings))
        labels = {key: name for item in data.values() for key, name in item.labels.items()}
        keys = sorted(selected or (data[end].labels if tab == "compare" else labels))
        result = BUILDERS[tab](data, requested, keys, labels, params)
        result["missing_dates"] = [day.isoformat() for day in requested
                                   if not any(key in data[day].health for key in keys)]
        result["read_errors"] = sum(item.errors for item in data.values())
        result["options"] = sorted(labels.items(), key=lambda item: item[1].casefold())
        result["now"] = now.replace(tzinfo=None).isoformat(timespec="seconds")
        result["latest_minute"] = None
        for day in reversed(requested):
            last = max((max(data[day].channels.get(key, {}), default=-1) for key in keys), default=-1)
            if last >= 0:
                result["latest_minute"] = f"{day.isoformat()}T{format_minute(last)}"
                break
        if tab == "compare":
            last = next((row[0] for row in reversed(result["points"]) if row[1] is not None), None)
            result["latest_minute"] = f"{end.isoformat()}T{last}" if last is not None else None
        elif tab == "share":
            result["latest_minute"] = f'{end.isoformat()}T{result["time"]}' if result["time"] is not None else None
        elif tab == "videos":
            result["latest_minute"] = result.get("last_reading")
        elif tab == "health":
            result["latest_minute"] = max((row["latest"] for row in result["rows"] if row["latest"]), default=None)
        return result


def name(key, labels):
    return labels.get(key, LABELS.get(key, key))


def compare(data, days, keys, _labels, _params):
    target = days[-1]
    history = [data[day].combined(keys) for day in data if day != target]
    current = data[target].combined(keys)
    previous = history[-1]
    points = []
    for i in range(data[target].start_minute, data[target].end_minute + 1):
        reference = [values[i] for values in history if i in values]
        points.append([format_minute(i), current.get(i), previous.get(i),
                       median(reference) if len(reference) >= 3 else None, len(reference)])
    return {"date": target.isoformat(), "points": points}


def changes(data, days, keys, labels, params):
    mode = params.get("mode", "channel")
    leaders = {window: {"rise": [], "drop": []} for window in WINDOWS}
    timelines = defaultdict(dict)
    titles = {}
    for day in days:
        item = data[day]
        titles.update(item.titles)
        offset = day.toordinal() * 1440
        series = ({key: item.channels.get(key, {}) for key in keys} if mode == "channel" else
                  {key: values for key, values in item.videos.items() if key[0] in keys})
        for key, values in series.items():
            timelines[key].update((offset + index, value) for index, value in values.items())
    for key, values in timelines.items():
        channel, video = (key, None) if mode == "channel" else key
        streak, last, extremes = 0, -2, {}
        for index in sorted(values):
            streak = streak + 1 if index == last + 1 else 1
            last = index
            for window in WINDOWS:
                if streak > window:
                    delta = values[index] - values[index - window]
                    group = index // 1440, window, "rise" if delta > 0 else "drop"
                    if delta and abs(delta) > abs(extremes.get(group, (0, 0))[0]):
                        extremes[group] = delta, index
        for (_, window, direction), (delta, index) in extremes.items():
            start_day, start_time = minute_parts(index - window)
            end_day, end_time = minute_parts(index)
            leaders[window][direction].append({
                "channel": name(channel, labels), "video": video, "title": titles.get(key),
                "from_date": start_day, "date": end_day, "from": start_time, "to": end_time,
                "before": values[index - window], "after": values[index], "delta": delta,
            })
    return {"groups": [
        {"minutes": window, **{
            trend: sorted(entries, key=lambda row: abs(row["delta"]), reverse=True)[:5]
            for trend, entries in groups.items()
        }} for window, groups in leaders.items()
    ]}


def share(data, days, keys, labels, _params):
    day = days[-1]
    item = data[day]
    complete = item.combined(keys)
    latest = max(complete, default=None)
    total = complete.get(latest)
    return {"date": day.isoformat(), "time": format_minute(latest) if latest is not None else None,
            "total": total, "tracked": len(keys),
            "rows": [{"key": key, "name": name(key, labels), "count": value,
                      "share": value / total * 100 if total and value is not None else None}
                     for key in keys for value in [item.channels.get(key, {}).get(latest)]]}


def video_timeline(data, days, keys, _labels, params):
    channel = params["video_channel"]
    choice = channel, params["video"]
    daily_peaks = [data[day].video_peaks[choice] for day in days if choice in data[day].video_peaks] if channel in keys else []
    if not daily_peaks:
        return {"detail": None, "points": [], "last_reading": None, "last_count": None}
    start = datetime.combine(days[0], time.min)
    start_offset = data[days[0]].start_minute
    end_offset = (len(days) - 1) * 1440 + data[days[-1]].end_minute
    band = chart_band(len(days), end_offset - start_offset + 1)
    peaks, last_offset, last_count = {}, -1, None
    for day_offset, day in enumerate(days):
        for minute, count in data[day].videos.get(choice, {}).items():
            offset = day_offset * 1440 + minute
            bucket = start_offset + (offset - start_offset) // band * band
            peaks[bucket] = max(count, peaks.get(bucket, 0))
            if offset > last_offset:
                last_offset, last_count = offset, count

    def label(offset):
        return (start + timedelta(minutes=offset)).isoformat(timespec="minutes")

    series = [[label(offset), peaks.get(offset)] for offset in range(start_offset, end_offset + 1, band)]
    last_reading = label(last_offset) if last_offset >= 0 else None
    peak = max((reading for reading in daily_peaks if reading is not None), key=lambda reading: reading[0], default=None)
    detail = {
        "peak": peak[0] if peak else None,
        "peak_at": peak[1].isoformat(timespec="seconds") if peak else None,
        "band": band,
    }
    return {"detail": detail,
            "points": series, "last_reading": last_reading, "last_count": last_count}


def health(data, days, keys, labels, _params):
    rows = []
    for key in keys:
        row = {"name": name(key, labels), "samples": 0, "counts": 0, "errors": 0,
               "inactive": 0, "elapsed": 0, "latest": None}
        for day in days:
            item = data[day]
            row["elapsed"] += max(0, item.end_minute - item.start_minute + 1)
            stats = item.health.get(key)
            if stats:
                row["samples"] += len(stats["sample_minutes"])
                row["counts"] += len(item.channels.get(key, {}))
                row["errors"] += len(stats["error_minutes"])
                row["inactive"] += len(stats["no_live_minutes"])
                row["latest"] = minute_text(stats["latest"]) or row["latest"]
        rows.append(row)
    return {"rows": rows}


BUILDERS = {
    "compare": compare,
    "changes": changes,
    "share": share,
    "videos": video_timeline,
    "health": health,
}
