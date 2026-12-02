"""On-demand analytics for the YouTube dashboard tabs."""

from collections import defaultdict, deque
from datetime import date, timedelta
from statistics import median
from threading import Lock

from archive import LABELS, POLL_ERRORS, minute_measurements, saved_file_status


TABS = {
    "compare": "Same-time comparison",
    "changes": "Rises and drops",
    "peaks": "Peak audience",
    "share": "Channel share",
    "videos": "Video drill-down",
    "heatmap": "Hourly heatmap",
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
    def __init__(self, samples, labels, errors, end_minute, saved):
        self.samples = samples
        self.labels = labels
        self.errors = errors
        self.saved = saved
        self.end_minute = end_minute
        self.channels = defaultdict(dict)
        self.videos = defaultdict(dict)
        self.video_live = {}
        self.titles = {}
        self.health = defaultdict(lambda: {
            "sample_minutes": set(), "no_live_minutes": set(), "error_minutes": set(), "latest": None,
        })
        scoped = [row for row in samples if row[0].hour * 60 + row[0].minute <= end_minute]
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
                    first, _, peak = self.video_live.get(key, (index, index, None))
                    self.video_live[key] = first, index, max(count, peak or 0) if count is not None else peak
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

    def get_day(self, day, now, available, selected):
        end_minute = now.hour * 60 + now.minute if day == now.date() else 1439
        if day not in available:
            return Day([], {}, 0, end_minute, {})
        rows, names, errors, saved = self.archive.day(day, selected)
        key = day, frozenset(selected)
        with self.lock:
            cached = self.cache.get(key)
            if cached is None or cached.samples is not rows or cached.end_minute != end_minute:
                cached = Day(rows, names, errors, end_minute, saved)
                if len(self.cache) >= 40 and key not in self.cache:
                    self.cache.pop(next(iter(self.cache)))
                self.cache[key] = cached
            return cached

    def report(self, tab, start, end, selected, now, params):
        available = set(self.archive.dates())
        requested = [end] if tab in {"compare", "share"} else list(days_between(start, end))
        history = list(days_between(end - timedelta(days=7), end - timedelta(days=1))) if tab == "compare" else []
        # Share requires all channels for its denominator. Other tabs can skip
        # unopened channels on cold archive reads.
        scope = () if tab == "share" else selected
        if params.get("detail_only"):
            channel = params.get("video_channel")
            if channel and (not selected or channel in selected):
                scope = (channel,)
        dates = history + requested
        readings = self.archive.map_days(dates, lambda day: self.get_day(day, now, available, scope))
        data = dict(zip(dates, readings))
        labels = {key: name for item in data.values() for key, name in item.labels.items()}
        keys = sorted(selected or labels)
        result = BUILDERS[tab](data, requested, keys, labels, params)
        result["missing_dates"] = [day.isoformat() for day in requested
                                   if not any(key in data[day].health for key in keys)]
        result["read_errors"] = sum(item.errors for item in data.values())
        result["options"] = sorted(labels.items(), key=lambda item: item[1].casefold())
        result["now"] = now.replace(tzinfo=None).isoformat(timespec="seconds")
        reference = data[end]
        latest = max((stats["latest"] for key, stats in reference.health.items()
                      if key in keys and stats["latest"] is not None), default=None)
        result["latest_sample"] = latest.isoformat(timespec="seconds") if latest is not None else None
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
        elif tab == "videos" and params.get("video"):
            result["latest_minute"] = result.get("last_reading")
        elif tab == "health":
            result["latest_minute"] = max((row["latest"] for row in result["rows"] if row["latest"]), default=None)
        result["latest_saved_file"] = next((status for day in reversed(requested)
                                            if (status := saved_file_status(data[day].saved, keys))), None)
        return result


def name(key, labels):
    return labels.get(key, LABELS.get(key, key))


def compare(data, days, keys, _labels, _params):
    target = days[-1]
    history = [data[day].combined(keys) for day in data if day != target]
    current = data[target].combined(keys)
    previous = history[-1]
    points = []
    for i in range(data[target].end_minute + 1):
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


def peaks(data, days, keys, labels, _params):
    series = {key: {} for key in keys}
    if len(keys) > 1:
        series[None] = {}
    for day in days:
        item = data[day]
        offset = day.toordinal() * 1440
        for key, output in series.items():
            values = item.channels.get(key, {}) if key is not None else item.combined(keys)
            output.update((offset + index, value) for index, value in values.items())
    results = []
    for key, values in series.items():
        label = name(key, labels) if key is not None else "Selected channels combined"
        best = {"name": label, "peak": None, "average": None}
        window = deque()
        last, running = -2, 0
        for index, count in sorted(values.items()):
            if best["peak"] is None or count > best["peak"]:
                best.update(peak=count, peak_at=" ".join(minute_parts(index)))
            if index != last + 1:
                window.clear()
                running = 0
            if len(window) == 15:
                running -= window.popleft()
            window.append(count)
            running += count
            last = index
            if len(window) == 15 and (best["average"] is None or running / 15 > best["average"]):
                start_day, start_at = minute_parts(index - 14)
                end_day, end_at = minute_parts(index)
                end_label = end_at if start_day == end_day else f"{end_day} {end_at}"
                best.update(average=running / 15, average_at=f"{start_day} {start_at}–{end_label}")
        results.append(best)
    if None in series:
        results.insert(0, results.pop())
    return {"rows": results}


def share(data, days, keys, labels, _params):
    day = days[-1]
    item = data[day]
    tracked = sorted(item.labels)
    complete = item.combined(tracked)
    latest = max(complete, default=None)
    total = complete.get(latest)
    return {"date": day.isoformat(), "time": format_minute(latest) if latest is not None else None,
            "total": total, "tracked": len(tracked),
            "rows": [{"name": name(key, labels), "count": value,
                      "share": value / total * 100 if total and value is not None else None}
                     for key in keys for value in [item.channels.get(key, {}).get(latest)]]}


def videos(data, days, keys, labels, params):
    catalog = {}
    choice = params.get("video_channel"), params.get("video")
    detail_only = params.get("detail_only", False)
    for day in days:
        item = data[day]
        live = item.video_live
        entries = ([(choice, live[choice])] if choice in live else []) if detail_only else live.items()
        for key, (first, last, peak) in entries:
            if key[0] not in keys:
                continue
            stamp = f"{day.isoformat()}T{format_minute(first)}"
            row = catalog.setdefault(key, {"channel": name(key[0], labels), "channel_key": key[0],
                                           "video": key[1], "peak": None, "first": stamp})
            row["title"] = item.titles.get(key) or row.get("title", key[1])
            if peak is not None:
                row["peak"] = max(row["peak"] or 0, peak)
            row["last"] = f"{day.isoformat()}T{format_minute(last)}"
    # Stream ranking is cheap. Only materialize a chart after a video is chosen.
    search = params.get("search", "").strip().casefold()
    catalog_rows = [] if detail_only else sorted(
        catalog.values(), key=lambda row: (-(row["peak"] if row["peak"] is not None else -1), row["video"], row["channel_key"])
    )
    if search:
        catalog_rows = [row for row in catalog_rows if search in f'{row["title"]} {row["video"]} {row["channel"]}'.casefold()]
    detail = catalog.get(choice)
    series, shares, last_reading, last_count = [], [], None, None
    if detail:
        for day in days:
            item = data[day]
            minute_values = item.videos.get(choice, {})
            channel = item.channels.get(choice[0], {})
            for index in range(item.end_minute + 1):
                count = minute_values.get(index)
                denominator = channel.get(index)
                label = f"{day.isoformat()}T{format_minute(index)}"
                series.append([label, count])
                if count is not None:
                    last_reading = label
                    last_count = count
                if count is not None and denominator:
                    shares.append((count, denominator))
        if shares:
            detail["share"] = 100 * sum(count for count, _ in shares) / sum(total for _, total in shares)
        # Reduce response size on long ranges. Null buckets remain explicit gaps.
        band = 1 if len(days) == 1 else 5 if len(days) <= 7 else 15
        series = [[series[i][0], max((point[1] for point in series[i:i + band] if point[1] is not None), default=None)]
                  for i in range(0, len(series), band)]
        detail["band"] = band
    return {"rows": catalog_rows[:100], "matches": len(catalog_rows), "detail": detail,
            "points": series, "last_reading": last_reading, "last_count": last_count}


def heatmap(data, days, keys, _labels, _params):
    result = []
    for day in days:
        groups = [[] for _ in range(24)]
        for i, count in data[day].combined(keys).items():
            groups[i // 60].append(count)
        result.append({"date": day.isoformat(), "hours": [
            [round(sum(values) / len(values)) if values else None, len(values)] for values in groups
        ]})
    return {"rows": result}


def health(data, days, keys, labels, _params):
    rows = []
    for key in keys:
        row = {"name": name(key, labels), "samples": 0, "counts": 0, "errors": 0,
               "inactive": 0, "elapsed": 0, "latest": None}
        for day in days:
            item = data[day]
            row["elapsed"] += item.end_minute + 1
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
    "peaks": peaks,
    "share": share,
    "videos": videos,
    "heatmap": heatmap,
    "health": health,
}
