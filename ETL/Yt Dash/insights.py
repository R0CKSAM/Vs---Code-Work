"""On-demand analytics for the YouTube dashboard tabs."""

from collections import defaultdict, deque
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, time, timedelta
from statistics import median
from threading import Lock

from archive import LABELS, saved_file_status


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
        states = defaultdict(dict)
        for stamp, channel, video, title, count, status in samples:
            index = stamp.hour * 60 + stamp.minute
            health = self.health[channel]
            health["sample_minutes"].add(index)
            health["latest"] = stamp
            if status in {"lookup_error", "channel_discovery_error"}:
                health["error_minutes"].add(index)
            state = states[channel].setdefault(index, {})
            if status == "no_live_streams":
                state.clear()
                health["no_live_minutes"].add(index)
            else:
                health["no_live_minutes"].discard(index)
                if video:
                    key = (channel, video)
                    if title:
                        self.titles[key] = title
                    if status == "is_live":
                        state[video] = count
                        first, _ = self.video_live.setdefault(key, (index, index))
                        self.video_live[key] = first, index
                    elif status in {"lookup_error", "end_pending"}:
                        state[video] = None
                    elif status == "stream_ended":
                        state.pop(video, None)
        for channel, minutes in states.items():
            for index, state in minutes.items():
                for video, count in state.items():
                    if count is not None:
                        self.videos[channel, video][index] = count
                if state and all(count is not None for count in state.values()):
                    self.channels[channel][index] = sum(state.values())
                elif not state and index in self.health[channel]["no_live_minutes"]:
                    self.channels[channel][index] = 0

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
        self.reader = ThreadPoolExecutor(max_workers=3, thread_name_prefix="insight-archive")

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
        dates = history + requested
        if len(dates) == 1:
            data = {end: self.get_day(end, now, available, scope)}
        else:
            data = dict(zip(dates, self.reader.map(lambda day: self.get_day(day, now, available, scope), dates)))
        labels = {key: name for item in data.values() for key, name in item.labels.items()}
        keys = sorted(selected or labels)
        result = BUILDERS[tab](data, requested, keys, labels, params)
        result["missing_dates"] = [day.isoformat() for day in requested if not data[day].labels]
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
    for day in days:
        item = data[day]
        series = ({key: item.channels.get(key, {}) for key in keys} if mode == "channel" else
                  {key: values for key, values in item.videos.items() if key[0] in keys})
        for key, values in series.items():
            channel, video = (key, None) if mode == "channel" else key
            streak = 0
            last = -2
            extremes = {}
            for index in sorted(values):
                streak = streak + 1 if index == last + 1 else 1
                last = index
                for window in WINDOWS:
                    if streak <= window:
                        continue
                    delta = values[index] - values[index - window]
                    if delta:
                        group = window, "rise" if delta > 0 else "drop"
                        if group not in extremes or abs(delta) > abs(extremes[group][0]):
                            extremes[group] = delta, index
            for (window, direction), (delta, index) in extremes.items():
                leaders[window][direction].append({
                    "channel": name(channel, labels), "video": video,
                    "title": item.titles.get(key), "date": day.isoformat(),
                    "from": format_minute(index - window), "to": format_minute(index),
                    "before": values[index - window], "after": values[index], "delta": delta,
                })
    return {"groups": [
        {"minutes": window, **{
            trend: sorted(entries, key=lambda row: abs(row["delta"]), reverse=True)[:5]
            for trend, entries in groups.items()
        }} for window, groups in leaders.items()
    ]}


def peaks(data, days, keys, labels, _params):
    results = {}
    for day in days:
        item = data[day]
        series = [(name(key, labels), item.channels.get(key, {})) for key in keys]
        if len(keys) > 1:
            series.insert(0, ("Selected channels combined", item.combined(keys)))
        for label, values in series:
            best = results.setdefault(label, {"name": label, "peak": None, "average": None})
            window = deque()
            last = -2
            running = 0
            for index, count in sorted(values.items()):
                stamp = f"{day.isoformat()} {format_minute(index)}"
                if best["peak"] is None or count > best["peak"]:
                    best.update(peak=count, peak_at=stamp)
                if index != last + 1:
                    window.clear()
                    running = 0
                if len(window) == 15:
                    running -= window.popleft()
                window.append(count)
                running += count
                last = index
                if len(window) == 15 and (best["average"] is None or running / 15 > best["average"]):
                    best.update(average=running / 15, average_at=f"{day.isoformat()} {format_minute(index - 14)}–{format_minute(index)}")
    return {"rows": list(results.values())}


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
    for day in days:
        item = data[day]
        for key, (first, last) in item.video_live.items():
            if key[0] not in keys:
                continue
            stamp = f"{day.isoformat()}T{format_minute(first)}"
            row = catalog.setdefault(key, {"channel": name(key[0], labels), "channel_key": key[0],
                                           "video": key[1], "peak": None, "first": stamp})
            row["title"] = item.titles.get(key) or row.get("title", key[1])
            peak = max(item.videos.get(key, {}).values(), default=None)
            if peak is not None:
                row["peak"] = max(row["peak"] or 0, peak)
            row["last"] = f"{day.isoformat()}T{format_minute(last)}"
    # Stream ranking is cheap. Only materialize a chart after a video is chosen.
    search = params.get("search", "").strip().casefold()
    catalog_rows = sorted(catalog.values(), key=lambda row: (-(row["peak"] if row["peak"] is not None else -1), row["video"]))
    if search:
        catalog_rows = [row for row in catalog_rows if search in f'{row["title"]} {row["video"]} {row["channel"]}'.casefold()]
    choice = params.get("video_channel"), params.get("video")
    detail = catalog.get(choice)
    series, shares = [], []
    if detail:
        for day in days:
            item = data[day]
            minute_values = item.videos.get(choice, {})
            channel = item.channels.get(choice[0], {})
            for index in range(item.end_minute + 1):
                count = minute_values.get(index)
                denominator = channel.get(index)
                series.append([f"{day.isoformat()}T{format_minute(index)}", count])
                if count is not None and denominator:
                    shares.append((count, denominator))
        if shares:
            detail["share"] = 100 * sum(count for count, _ in shares) / sum(total for _, total in shares)
        # Reduce response size on long ranges. Null buckets remain explicit gaps.
        band = 1 if len(days) == 1 else 5 if len(days) <= 7 else 15
        series = [[series[i][0], max((point[1] for point in series[i:i + band] if point[1] is not None), default=None)]
                  for i in range(0, len(series), band)]
        detail["band"] = band
    return {"rows": catalog_rows[:100], "matches": len(catalog_rows), "detail": detail, "points": series}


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
