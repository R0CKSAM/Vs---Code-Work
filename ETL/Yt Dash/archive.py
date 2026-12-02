"""Read near-live YouTube samples without writing to the collector archive."""

from collections import defaultdict
from concurrent.futures import Future
from datetime import date, datetime, time, timedelta
from functools import lru_cache
import json
import logging
from pathlib import Path
import re
from threading import Lock, Semaphore
from time import monotonic
from zoneinfo import ZoneInfo

import duckdb

IST = ZoneInfo("Asia/Kolkata")
FILE = re.compile(r"(.+?)_(\d{2}-\d{2}-\d{4}_\d{2}-\d{2})(?:_[\w-]+)?\.parquet(\.journal)?$", re.I)
LABELS = {
    "indiatv": "India TV", "aajtak": "Aaj Tak", "abpnews": "ABP News",
    "zeenews": "Zee News", "republicbharat": "Republic Bharat",
    "tv9bharatvarsh": "TV9 Bharatvarsh", "ndtvindia": "NDTV India",
    "news18india": "News18 India",
}
FIELDS = ("date", "time", "video_id", "title", "concurrent_viewers", "status")
LOG = logging.getLogger(__name__)
MAX_DAYS = 31
EMPTY_DAY = ((), {}, 0, {})


def saved_file_status(saved, selected):
    latest = max((item for channel, item in saved.items() if not selected or channel in selected), default=None)
    if latest is None:
        return None
    slot, through, filename = latest
    return {"slot": slot.isoformat(timespec="minutes"), "through": through.isoformat(timespec="seconds"),
            "filename": filename}


def parse_sample(raw, day, channel):
    try:
        raw_date, raw_time, video, title, viewers, status = raw
        if date.fromisoformat(raw_date) != day:
            return None
        stamp = datetime.combine(day, time.fromisoformat(raw_time))
        if stamp.tzinfo is not None:
            return None
        viewers = viewers if type(viewers) is int and viewers >= 0 else None
        return stamp, channel, video or "", title or "", viewers, status or ""
    except (TypeError, ValueError):
        return None


@lru_cache(maxsize=16)
def read_final_files(files):
    if not files:
        return []
    with duckdb.connect(config={"threads": 2, "memory_limit": "512MB"}) as connection:
        return connection.execute(
            f'SELECT filename, {", ".join(FIELDS)} '
            'FROM read_parquet(?, union_by_name=true, hive_partitioning=false, filename=true) ORDER BY filename',
            [list(files)],
        ).fetchall()


def journal_rows(path):
    with path.open("rb") as reader:
        for line in reader:
            if not line.endswith(b"\n"):
                break
            try:
                yield json.loads(line)
            except (UnicodeError, ValueError):
                LOG.warning("A journal record could not be read: %s", path.name)


class Archive:
    def __init__(self, root):
        self.root = Path(root)
        self.lock = Lock()
        self.cache = {}
        self.pending = {}
        self.read_slots = Semaphore(3)
        self.cached_dates = (float("-inf"), [])

    def dates(self):
        with self.lock:
            tick = monotonic()
            if tick - self.cached_dates[0] >= 30:
                dates = []
                year_dirs = [self.root] if self.root.name.startswith("year=") else self.root.glob("year=*")
                for year_dir in year_dirs:
                    for month_dir in year_dir.glob("month=*"):
                        for day_dir in month_dir.glob("day=*"):
                            try:
                                day = date(int(year_dir.name[5:]), int(month_dir.name[6:]), int(day_dir.name[4:]))
                            except ValueError:
                                continue
                            if day_dir.is_dir():
                                dates.append(day)
                # Iterating the root explicitly distinguishes an unreachable share from an empty one.
                if not dates:
                    list(self.root.iterdir())
                self.cached_dates = (tick, sorted(set(dates)))
            return self.cached_dates[1]

    def day(self, day, selected=()):
        key = day, frozenset(selected)
        with self.lock:
            tick = monotonic()
            ttl = 20 if day >= datetime.now(IST).date() else 1800
            for candidate in ((day, frozenset()), key):
                cached = self.cache.get(candidate)
                if cached and tick - cached[0] < ttl:
                    return cached[1]
            pending = self.pending.get((day, frozenset())) or self.pending.get(key)
            leader = pending is None
            if leader:
                pending = self.pending[key] = Future()
        if not leader:
            return pending.result()
        try:
            with self.read_slots:
                result = self.read_day(day, key[1])
            with self.lock:
                if len(self.cache) >= 40 and key not in self.cache:
                    self.cache.pop(next(iter(self.cache)))
                self.cache[key] = (monotonic(), result)
            pending.set_result(result)
        except BaseException as error:
            pending.set_exception(error)
            raise
        finally:
            with self.lock:
                del self.pending[key]
        return result

    def read_day(self, day, selected=()):
        year_dir = self.root if self.root.name.startswith("year=") else self.root / f"year={day:%Y}"
        folder = year_dir / f"month={day:%m}" / f"day={day:%d}"
        try:
            paths = sorted(folder.iterdir())
        except FileNotFoundError:
            return EMPTY_DAY
        labels, channels, slots, finalized, journals = {}, {}, {}, [], []
        for path in paths:
            match = FILE.fullmatch(path.name)
            if match:
                key = match[1].casefold()
                labels[key] = LABELS.get(key, match[1])
                if selected and key not in selected:
                    continue
                channels[str(path)] = key
                try:
                    slots[str(path)] = (datetime.strptime(match[2], "%d-%m-%Y_%H-%M"),
                                        path.name.removesuffix(".journal"))
                except ValueError:
                    continue
                (journals if match[3] else finalized).append(str(path))
        samples = {}
        saved = {}
        errors = 0

        def add(sample, path, committed):
            result = parse_sample(sample, day, channels[path])
            if result is not None:
                stamp, channel, video, title, viewers, status = result
                samples[stamp, channel, video] = (stamp, channel, video, title, viewers, status)
                if committed:
                    slot, filename = slots[path]
                    candidate = (slot, stamp, filename)
                    if channel not in saved or candidate > saved[channel]:
                        saved[channel] = candidate

        try:
            for filename, *sample in read_final_files(tuple(finalized)):
                add(sample, filename, True)
        except (duckdb.Error, OSError):
            for filename in finalized:
                try:
                    for _, *sample in read_final_files((filename,)):
                        add(sample, filename, True)
                except (duckdb.Error, OSError):
                    errors += 1
                    LOG.exception("Could not read archive file %s", Path(filename).name)
        for filename in journals:
            try:
                for sample in journal_rows(Path(filename)):
                    add(sample, filename, False)
            except FileNotFoundError:
                # The collector may publish the file and remove its journal between listing and reading.
                published = filename.removesuffix(".journal")
                try:
                    for _, *sample in read_final_files((published,)):
                        add(sample, filename, True)
                except (duckdb.Error, OSError):
                    errors += 1
                    LOG.warning("Journal rolled over before a sample could be read: %s", Path(filename).name)
            except OSError:
                errors += 1
                LOG.exception("Could not open journal %s", Path(filename).name)
        return sorted(samples.values(), key=lambda sample: sample[0]), labels, errors, saved

    def report(self, start, end, selected, today):
        available = set(self.dates())
        latest = None
        missing, labels, minutes, streams = [], {}, defaultdict(dict), {}
        saved_status = None
        errors = 0
        for offset in range((end - start).days + 1):
            day = start + timedelta(days=offset)
            rows, names, read_errors, saved = self.day(day) if day in available else EMPTY_DAY
            saved_status = saved_file_status(saved, selected) or saved_status
            if not rows:
                missing.append(day.isoformat())
            labels.update(names)
            errors += read_errors
            for stamp, channel, video, title, viewers, status in rows:
                if selected and channel not in selected:
                    continue
                latest = stamp
                minute = stamp.replace(second=0, microsecond=0)
                feed = minutes[minute].setdefault(channel, {"values": {}, "inactive": False})
                feed["inactive"] = status == "no_live_streams"
                if video and status == "is_live":
                    feed["values"][video] = viewers
                    key = (channel, video)
                    stream = streams.setdefault(key, [title, stamp, stamp, None])
                    stream[0], stream[2] = title or stream[0], stamp
                    if viewers is not None:
                        stream[3] = max(viewers, stream[3] or 0)
                elif video and status in {"lookup_error", "end_pending"}:
                    feed["values"][video] = None
                elif video and status == "stream_ended":
                    feed["values"].pop(video, None)
                elif status == "no_live_streams":
                    feed["values"].clear()

        keys = sorted(selected or labels.keys())
        start_at = datetime.combine(start, time.min)
        last_at = datetime.combine(end, time(23, 59))
        if end >= today.date():
            last_at = min(last_at, today.replace(second=0, microsecond=0, tzinfo=None))
        points, channel_minutes = [], defaultdict(dict)
        for i in range(max(0, int((last_at - start_at).total_seconds() // 60) + 1)):
            minute = start_at + timedelta(minutes=i)
            feeds = minutes.get(minute, {})
            observed = {}
            for channel, feed in feeds.items():
                measured = [value for value in feed["values"].values() if value is not None]
                if measured:
                    observed[channel] = sum(measured)
                elif not feed["values"] and feed["inactive"]:
                    observed[channel] = 0
                if channel in observed:
                    channel_minutes[channel][minute] = observed[channel]
            points.append((minute, sum(observed.values()) if observed else None, len(observed)))

        def stamp_text(value):
            return value.isoformat(timespec="minutes") if value else None

        channels = []
        for key in keys:
            tracked = channel_minutes[key]
            last = max(tracked, default=None)
            channels.append({
                "key": key, "name": labels.get(key, LABELS.get(key, key)),
                "latest": tracked.get(last), "last": stamp_text(last),
                "peak": max(tracked.values(), default=None), "minutes": len(tracked),
            })
        videos = [
            {"channel": labels.get(channel, channel), "channel_key": channel, "video": video, "title": title,
             "first": stamp_text(first), "last": stamp_text(last), "peak": peak}
            for (channel, video), (title, first, last, peak) in streams.items()
        ]
        videos.sort(key=lambda item: (-(item["peak"] if item["peak"] is not None else -1), item["video"]))
        return {
            "points": points, "channel_minutes": channel_minutes,
            "latest_sample": latest.isoformat(timespec="seconds") if latest else None,
            "latest_saved_file": saved_status,
            "missing_dates": missing, "read_errors": errors, "channels": channels,
            "options": sorted(labels.items(), key=lambda row: row[1].casefold()),
            "videos": videos[:100], "video_count": len(videos),
        }
