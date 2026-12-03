"""Read near-live YouTube samples without writing to the collector archive."""

from collections import defaultdict, deque
from concurrent.futures import Future, ThreadPoolExecutor
from datetime import date, datetime, time, timedelta
from functools import lru_cache
from itertools import islice
import json
import logging
from os import scandir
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
LIVE_POLL_AGE = timedelta(minutes=5)
EMPTY_DAY = ((), {}, 0, {})
POLL_ERRORS = {"lookup_error", "channel_discovery_error", "source_error"}
UNRESOLVED = POLL_ERRORS | {"end_pending"}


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
        if stamp.tzinfo is not None or any(item is not None and not isinstance(item, str)
                                          for item in (video, title, status)):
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
            [[path for path, _, _ in files]],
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
                yield None


def file_version(path, stat):
    return path, stat.st_mtime_ns, stat.st_size


def minute_measurements(samples):
    """Reduce the last poll per channel/minute without blending separate polls."""
    polls = {}
    for stamp, channel, video, _title, viewers, status in samples:
        key = stamp.replace(second=0, microsecond=0), channel
        poll = polls.get(key)
        if poll is None or stamp > poll[0]:
            poll = polls[key] = (stamp, {}, set())
        if stamp != poll[0]:
            continue
        values, statuses = poll[1:]
        statuses.add(status)
        if status == "is_live" and video:
            values[video] = viewers
    for (minute, channel), (_stamp, values, statuses) in polls.items():
        measured = {video: total for video, total in values.items() if total is not None}
        inactive = not values and "no_live_streams" in statuses and not statuses.intersection(UNRESOLVED)
        reported = sum(measured.values()) if measured or inactive else None
        complete = reported if len(measured) == len(values) and not statuses.intersection(UNRESOLVED) else None
        yield minute, channel, reported, complete, measured, inactive


class Archive:
    def __init__(self, root):
        self.root = Path(root)
        self.lock = Lock()
        self.cache = {}
        self.pending = {}
        self.read_slots = Semaphore(3)
        self.reader = ThreadPoolExecutor(max_workers=3, thread_name_prefix="youtube-archive")
        self.cached_dates = (float("-inf"), [])

    def map_days(self, dates, load):
        if len(dates) <= 1:
            yield from map(load, dates)
            return
        remaining = iter(dates)
        pending = deque(self.reader.submit(load, day) for day in islice(remaining, 3))
        try:
            while pending:
                result = pending.popleft().result()
                day = next(remaining, None)
                if day is not None:
                    pending.append(self.reader.submit(load, day))
                yield result
        finally:
            for job in pending:
                job.cancel()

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
            with scandir(folder) as entries:
                paths = sorted(entries, key=lambda entry: entry.name)
        except FileNotFoundError:
            return EMPTY_DAY
        labels, channels, slots, finalized, journals = {}, {}, {}, [], []
        unreadable = set()
        for path in paths:
            match = FILE.fullmatch(path.name)
            if match:
                key = match[1].casefold()
                labels[key] = LABELS.get(key, match[1])
                if selected and key not in selected:
                    continue
                try:
                    slots[path.path] = (datetime.strptime(match[2], "%d-%m-%Y_%H-%M"),
                                        path.name.removesuffix(".journal"))
                except ValueError:
                    continue
                channels[path.path] = key
                if match[3]:
                    journals.append(path.path)
                else:
                    try:
                        finalized.append(file_version(path.path, path.stat(follow_symlinks=False)))
                    except OSError:
                        unreadable.add(path.path)
        samples = {}
        saved = {}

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
            else:
                unreadable.add(path)

        try:
            for filename, *sample in read_final_files(tuple(finalized)):
                add(sample, filename, True)
        except (duckdb.Error, OSError):
            for version in finalized:
                filename = version[0]
                try:
                    for _, *sample in read_final_files((version,)):
                        add(sample, filename, True)
                except (duckdb.Error, OSError):
                    unreadable.add(filename)
                    LOG.exception("Could not read archive file %s", Path(filename).name)
        for filename in journals:
            try:
                for sample in journal_rows(Path(filename)):
                    add(sample, filename, False)
            except FileNotFoundError:
                # The collector may publish the file and remove its journal between listing and reading.
                published = filename.removesuffix(".journal")
                try:
                    for _, *sample in read_final_files((file_version(published, Path(published).stat()),)):
                        add(sample, filename, True)
                except (duckdb.Error, OSError):
                    unreadable.add(filename)
                    LOG.warning("Journal rolled over before a sample could be read: %s", Path(filename).name)
            except OSError:
                unreadable.add(filename)
                LOG.exception("Could not open journal %s", Path(filename).name)
        return sorted(samples.values(), key=lambda sample: sample[0]), labels, len(unreadable), saved

    def live_videos(self, selected, now):
        day = now.date()
        now = now.replace(tzinfo=None)
        samples, labels, _, _ = self.day(day, selected)
        if now - datetime.combine(day, time.min) < LIVE_POLL_AGE:
            previous, previous_labels, _, _ = self.day(day - timedelta(days=1), selected)
            samples = [*previous, *samples]
            labels = previous_labels | labels
        channels = set(selected or labels)
        polls = {}
        for stamp, channel, video, _title, _count, status in reversed(samples):
            if now - stamp > LIVE_POLL_AGE:
                break
            if stamp > now or channel not in channels:
                continue
            poll = polls.setdefault(channel, (stamp, set(), set()))
            if stamp == poll[0]:
                poll[2].add(status)
                if status == "is_live" and video:
                    poll[1].add(video)
        videos = set()
        as_of = None
        checked = 0
        for stamp, live_ids, statuses in polls.values():
            complete = not statuses.intersection(UNRESOLVED) and bool(
                live_ids or statuses.intersection({"no_live_streams", "stream_ended"})
            )
            if complete or live_ids:
                videos.update(live_ids)
                as_of = max(as_of, stamp) if as_of else stamp
                checked += complete
        return {
            "count": len(videos) if as_of else None,
            "checked": checked,
            "channels": len(channels),
            "as_of": as_of.isoformat(timespec="minutes") if as_of else None,
        }

    def report(self, start, end, selected, today, *, all_videos=False):
        available = set(self.dates())
        latest = None
        missing, labels, streams = [], {}, {}
        channel_minutes = defaultdict(dict)
        combined = defaultdict(lambda: [0, 0])
        saved_status = None
        errors = 0
        start_at = datetime.combine(start, time.min)
        last_at = datetime.combine(end, time(23, 59))
        if end >= today.date():
            last_at = min(last_at, today.replace(second=0, microsecond=0, tzinfo=None))
        before = last_at + timedelta(minutes=1)
        days = [start + timedelta(days=offset) for offset in range((end - start).days + 1)]
        readings = self.map_days(days, lambda day: self.day(day, selected) if day in available else EMPTY_DAY)
        for day, (rows, names, read_errors, saved) in zip(days, readings):
            rows = [row for row in rows if row[0] < before and (not selected or row[1] in selected)]
            saved_status = saved_file_status(saved, selected) or saved_status
            if not rows:
                missing.append(day.isoformat())
            labels.update(names)
            errors += read_errors
            if rows:
                latest = rows[-1][0]
            for stamp, channel, video, title, viewers, status in rows:
                if video and status == "is_live":
                    key = (channel, video)
                    stream = streams.setdefault(key, [title, stamp, stamp, None])
                    stream[0], stream[2] = title or stream[0], stamp
                    if viewers is not None:
                        stream[3] = max(viewers, stream[3] or 0)
            for minute, channel, reported, _complete, _measured, _inactive in minute_measurements(rows):
                if reported is not None:
                    channel_minutes[channel][minute] = reported
                    combined[minute][0] += reported
                    combined[minute][1] += 1

        keys = sorted(selected or labels.keys())
        points = []
        for i in range(max(0, int((last_at - start_at).total_seconds() // 60) + 1)):
            minute = start_at + timedelta(minutes=i)
            total, count = combined.get(minute, (None, 0))
            points.append((minute, total, count))

        def stamp_text(value):
            return value.isoformat(timespec="minutes") if value else None

        channels = []
        for key in keys:
            tracked = channel_minutes[key]
            last = max(tracked, default=None)
            channels.append({
                "key": key, "name": labels.get(key, LABELS.get(key, key)),
                "latest": tracked.get(last), "last": stamp_text(last),
                "average": sum(tracked.values()) / len(tracked) if tracked else None,
                "peak": max(tracked.values(), default=None), "minutes": len(tracked),
            })
        videos = [
            {"channel": labels.get(channel, channel), "channel_key": channel, "video": video, "title": title,
             "first": stamp_text(first), "last": stamp_text(last), "peak": peak}
            for (channel, video), (title, first, last, peak) in streams.items()
        ]
        videos.sort(key=lambda item: (-(item["peak"] if item["peak"] is not None else -1),
                                      item["video"], item["channel_key"]))
        return {
            "points": points, "channel_minutes": channel_minutes,
            "latest_sample": latest.isoformat(timespec="seconds") if latest else None,
            "latest_saved_file": saved_status,
            "missing_dates": missing, "read_errors": errors, "channels": channels,
            "options": sorted(labels.items(), key=lambda row: row[1].casefold()),
            "videos": videos if all_videos else videos[:100], "video_count": len(videos),
        }
