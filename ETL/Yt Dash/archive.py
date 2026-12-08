"""Read near-live YouTube samples without writing to the collector archive."""

from collections import defaultdict, deque, OrderedDict
from concurrent.futures import Future, ThreadPoolExecutor
from dataclasses import dataclass
from datetime import date, datetime, time, timedelta
from functools import cached_property, lru_cache
from heapq import merge
from itertools import islice
import json
import logging
from operator import itemgetter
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
LIVE_POLL_AGE = timedelta(minutes=5)
EMPTY_DAY = ((), {}, 0)
POLL_ERRORS = {"lookup_error", "channel_discovery_error", "source_error"}
UNRESOLVED = POLL_ERRORS | {"end_pending"}
INACTIVE_POLL = {"no_live_streams", "stream_ended"}


def chart_band(days, minutes=None):
    if days == 1 or (minutes is not None and minutes <= 1440):
        return 1
    if days <= 7:
        return 5
    minutes = days * 1440
    for band in (15, 30, 60, 120, 240, 480, 720, 1440):
        if minutes <= band * 3000:
            return band
    return ((days + 2999) // 3000) * 1440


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
    source = 'FROM read_parquet(?, union_by_name=?, hive_partitioning=false, filename=true)'
    statement = f'SELECT filename, {", ".join(FIELDS)} {source} ORDER BY filename'
    paths = [path for path, _, _ in files]
    with duckdb.connect(config={"threads": 2, "memory_limit": "512MB"}) as connection:
        try:
            return connection.execute(statement, [paths, False]).fetchall()
        except (duckdb.BinderException, duckdb.ConversionException, duckdb.InvalidInputException):
            # Older partitions can contain files with a different schema.
            try:
                return connection.execute(statement, [paths, True]).fetchall()
            except duckdb.BinderException:
                description = connection.execute(f"DESCRIBE SELECT * {source}", [paths, True]).fetchall()
                names = {column[0].casefold() for column in description}
                columns = ", ".join(field if field in names else f"NULL AS {field}" for field in FIELDS)
                return connection.execute(f"SELECT filename, {columns} {source} ORDER BY filename", [paths, True]).fetchall()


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
        inactive = not values and bool(statuses & INACTIVE_POLL) and not statuses.intersection(UNRESOLVED)
        reported = sum(measured.values()) if measured or inactive else None
        complete = reported if len(measured) == len(values) and not statuses.intersection(UNRESOLVED) else None
        yield minute, channel, reported, complete, measured, inactive


@dataclass(slots=True)
class VideoSummary:
    title: str
    first: datetime
    last: datetime
    peak: int | None = None
    viewer_total: int = 0
    measured_minutes: int = 0


class DaySamples(tuple):
    @cached_property
    def overview(self):
        observed = set()
        minutes = defaultdict(dict)
        videos = defaultdict(dict)
        for stamp, channel, video, title, count, status in self:
            observed.add(channel)
            if video and status == "is_live":
                stream = videos[channel].get(video)
                if stream is None:
                    stream = videos[channel][video] = VideoSummary(title, stamp, stamp)
                stream.title, stream.last = title or stream.title, stamp
                if count is not None:
                    stream.peak = max(count, stream.peak or 0)
        for minute, channel, reported, _, measured, _ in minute_measurements(self):
            if reported is not None:
                minutes[channel][minute] = reported
            for video, viewers in measured.items():
                stream = videos[channel][video]
                stream.viewer_total += viewers
                stream.measured_minutes += 1
        return observed, minutes, videos


def read_report_days(archive, dates, load, progress):
    readings = archive.map_days(dates, load)
    if progress is None:
        yield from readings
        return
    total = len(dates)
    progress(0, total)
    for completed, day in enumerate(readings, 1):
        progress(completed, total)
        yield day


class Archive:
    def __init__(self, root):
        self.root = Path(root)
        self.lock = Lock()
        self.cache = OrderedDict()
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
                    self.cache.move_to_end(candidate)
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
                    self.cache.popitem(last=False)
                self.cache[key] = (monotonic(), result)
                self.cache.move_to_end(key)
            pending.set_result(result)
        except BaseException as error:
            pending.set_exception(error)
            raise
        finally:
            with self.lock:
                del self.pending[key]
        return result

    def read_day(self, day, selected=()):
        partition = f"year={day:%Y}"
        if self.root.name.startswith("year=") and self.root.name != partition:
            return EMPTY_DAY
        year_dir = self.root if self.root.name == partition else self.root / partition
        folder = year_dir / f"month={day:%m}" / f"day={day:%d}"
        try:
            with scandir(folder) as entries:
                paths = sorted(entries, key=lambda entry: entry.name)
        except FileNotFoundError:
            return EMPTY_DAY
        labels, channels, finalized, journals = {}, {}, defaultdict(list), []
        slot_times = {}
        live_day = day == datetime.now(IST).date()
        unreadable = set()
        for path in paths:
            match = FILE.fullmatch(path.name)
            if match:
                key = match[1].casefold()
                labels[key] = LABELS.get(key, match[1])
                if selected and key not in selected:
                    continue
                try:
                    slot_text = match[2]
                    if slot_text not in slot_times:
                        slot_times[slot_text] = datetime.strptime(slot_text, "%d-%m-%Y_%H-%M")
                    slot = slot_times[slot_text]
                except ValueError:
                    continue
                channels[path.path] = key
                if match[3]:
                    journals.append(path.path)
                else:
                    try:
                        group = slot.hour // 4 if live_day else 0
                        finalized[group].append(file_version(path.path, path.stat(follow_symlinks=False)))
                    except OSError:
                        unreadable.add(path.path)
        samples = {}

        def add(sample, path):
            result = parse_sample(sample, day, channels[path])
            if result is None:
                unreadable.add(path)
            else:
                samples[result[:3]] = result

        def read_batch(versions):
            try:
                yield from read_final_files(tuple(versions))
            except (duckdb.Error, OSError):
                if len(versions) == 1:
                    filename = versions[0][0]
                    unreadable.add(filename)
                    LOG.warning("Could not read archive file %s", Path(filename).name)
                else:
                    midpoint = len(versions) // 2
                    yield from read_batch(versions[:midpoint])
                    yield from read_batch(versions[midpoint:])

        # Merge in filename order so repeated samples resolve the same way across live blocks.
        batches = (read_batch(versions) for versions in finalized.values())
        for filename, *sample in merge(*batches, key=itemgetter(0)):
            add(sample, filename)
        for filename in journals:
            try:
                for sample in journal_rows(Path(filename)):
                    add(sample, filename)
            except FileNotFoundError:
                # The collector may publish the file and remove its journal between listing and reading.
                published = filename.removesuffix(".journal")
                try:
                    for _, *sample in read_final_files((file_version(published, Path(published).stat()),)):
                        add(sample, filename)
                except (duckdb.Error, OSError):
                    unreadable.add(filename)
                    LOG.warning("Journal rolled over before a sample could be read: %s", Path(filename).name)
            except OSError:
                unreadable.add(filename)
                LOG.exception("Could not open journal %s", Path(filename).name)
        return DaySamples(sorted(samples.values(), key=lambda sample: sample[0])), labels, len(unreadable)

    def live_videos(self, selected, now):
        day = now.date()
        now = now.replace(tzinfo=None)
        samples, labels, _ = self.day(day, selected)
        if now - datetime.combine(day, time.min) < LIVE_POLL_AGE:
            previous, previous_labels, _ = self.day(day - timedelta(days=1), selected)
            samples = [*previous, *samples]
            labels = previous_labels | labels
        channels = set(selected or labels)
        polls = {}
        for stamp, channel, video, _title, count, status in reversed(samples):
            if now - stamp > LIVE_POLL_AGE:
                break
            if stamp > now or channel not in channels:
                continue
            poll = polls.setdefault(channel, (stamp, {}, set()))
            if stamp == poll[0]:
                poll[2].add(status)
                if status == "is_live" and video:
                    poll[1][video] = count
        videos = set()
        readings = []
        as_of = None
        checked = 0
        for channel, (stamp, live_counts, statuses) in polls.items():
            complete = not statuses.intersection(UNRESOLVED) and bool(
                live_counts or statuses.intersection(INACTIVE_POLL)
            )
            if complete or live_counts:
                videos.update(live_counts)
                readings.extend({"channel_key": channel, "video": video, "viewers": viewers}
                                for video, viewers in live_counts.items())
                as_of = max(as_of, stamp) if as_of else stamp
                checked += complete
        return {
            "count": len(videos) if as_of else None,
            "checked": checked,
            "channels": len(channels),
            "as_of": as_of.isoformat(timespec="minutes") if as_of else None,
            "readings": readings,
        }

    def report(self, start, end, selected, today, *, time_band=(0, 1439), all_videos=False, progress=None):
        available = set(self.dates())
        missing, labels, streams = [], {}, {}
        channel_minutes = defaultdict(dict)
        combined = defaultdict(lambda: [0, 0])
        errors = 0
        start_at = datetime.combine(start, time.min) + timedelta(minutes=time_band[0])
        last_at = datetime.combine(end, time.min) + timedelta(minutes=time_band[1])
        if end >= today.date():
            last_at = min(last_at, today.replace(second=0, microsecond=0, tzinfo=None))
        before = last_at + timedelta(minutes=1)
        days = [start + timedelta(days=offset) for offset in range((end - start).days + 1)]
        readings = read_report_days(
            self, days, lambda day: self.day(day, selected) if day in available else EMPTY_DAY, progress,
        )
        for day, (rows, names, read_errors) in zip(days, readings):
            labels.update(names)
            errors += read_errors
            if not rows:
                missing.append(day.isoformat())
                continue
            if rows[0][0] < start_at or rows[-1][0] >= before:
                rows = DaySamples(row for row in rows if start_at <= row[0] < before)
            observed, minutes_by_channel, videos_by_channel = rows.overview
            tracked = observed.intersection(selected) if selected else observed
            if not tracked:
                missing.append(day.isoformat())
                continue
            for channel in tracked:
                for minute, reported in minutes_by_channel.get(channel, {}).items():
                    channel_minutes[channel][minute] = reported
                    combined[minute][0] += reported
                    combined[minute][1] += 1
                for video, daily in videos_by_channel.get(channel, {}).items():
                    key = (channel, video)
                    stream = streams.setdefault(key, VideoSummary(daily.title, daily.first, daily.last))
                    stream.title, stream.last = daily.title or stream.title, daily.last
                    if daily.peak is not None:
                        stream.peak = max(daily.peak, stream.peak or 0)
                    stream.viewer_total += daily.viewer_total
                    stream.measured_minutes += daily.measured_minutes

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
            {"channel": labels.get(channel, channel), "channel_key": channel, "video": video, "title": stream.title,
             "first": stamp_text(stream.first), "last": stamp_text(stream.last), "peak": stream.peak,
             "average": stream.viewer_total / stream.measured_minutes if stream.measured_minutes else None}
            for (channel, video), stream in streams.items()
        ]
        videos.sort(key=lambda item: (-(item["peak"] if item["peak"] is not None else -1),
                                      item["video"], item["channel_key"]))
        return {
            "points": points, "channel_minutes": channel_minutes,
            "missing_dates": missing, "read_errors": errors, "channels": channels,
            "options": sorted(labels.items(), key=lambda row: row[1].casefold()),
            "videos": videos if all_videos else videos[:100], "video_count": len(videos),
        }
