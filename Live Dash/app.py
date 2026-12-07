"""Today's STREAM dashboard. One process owns the local database and ingestion."""
import argparse
import concurrent.futures as futures
import datetime as dt
import gzip
import io
import json
import logging
import math
import os
import re
import signal
import threading
import time
from collections import OrderedDict
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import parse_qs, urlsplit

import duckdb
import orjson
import pyarrow as pa

from metrics import RAW_FIELDS, EXTRA_FIELDS, bounds, calculate, calculate_series, calculate_channel_series, filter_sql, normalize, quote
from source import connect, object_stamp, partitions
from channels import DERIVED_FIELDS,current_mapper
from geo import calculate_geo
from clients import calculate_clients

ROOT = Path(__file__).resolve().parent
LOG = logging.getLogger('live-dash')


class Store:
    def __init__(self, path, settings):
        self.lock = threading.RLock()
        self.con = duckdb.connect(str(path), config={
            'memory_limit': settings.get('memory_limit', '3GB'),
            'threads': settings.get('threads', 2), 'temp_directory': str(path.parent / 'scratch')})
        self.fields = sorted(set(RAW_FIELDS + EXTRA_FIELDS))
        self.con.execute('CREATE TABLE IF NOT EXISTS requests (_ts DOUBLE, _file VARCHAR, ' +
                         ','.join(quote(f) + ' VARCHAR' for f in self.fields) + ')')
        self.fields = [r[0] for r in self.con.execute('DESCRIBE requests').fetchall() if not r[0].startswith('_')]
        self.con.execute('''CREATE TABLE IF NOT EXISTS objects (
            key VARCHAR PRIMARY KEY, etag VARCHAR, size BIGINT, stamp DOUBLE,
            partition_day VARCHAR, generation BIGINT DEFAULT 1,
            processed_generation BIGINT DEFAULT 0, attempts INTEGER DEFAULT 0,
            retry_at DOUBLE DEFAULT 0, error VARCHAR DEFAULT '', rows BIGINT DEFAULT 0,
            rejected BIGINT DEFAULT 0, outside BIGINT DEFAULT 0)''')
        self.con.execute("UPDATE objects SET error='',retry_at=0,attempts=0 WHERE error LIKE 'InterruptedError: Stopping%'")
        self.revision = 0
        self.cache = OrderedDict()
        self.day = ''
        self.roll_day()
        self.enrich_channels()

    def enrich_channels(self):
        self.mapper=current_mapper()
        self.mapper.install_sql(self.con)
        added=False
        for name in DERIVED_FIELDS:
            if name not in self.fields:
                self.con.execute('ALTER TABLE requests ADD COLUMN '+quote(name)+' VARCHAR')
                self.fields.append(name);added=True
        self.con.execute('''CREATE TABLE IF NOT EXISTS enrichment_state (
            name VARCHAR PRIMARY KEY, version VARCHAR, updated_at DOUBLE)''')
        previous=self.con.execute("SELECT version FROM enrichment_state WHERE name='channel_tags'").fetchone()
        if not added and previous and previous[0]==self.mapper.version:
            return
        started=time.time()
        LOG.info('Applying approved channel mappings to existing requests; no S3 download required')
        self.con.execute('BEGIN TRANSACTION')
        try:
            # Resolve each distinct host/path pair once, then use a small hash join.
            dimensions=self.mapper.apply_existing(self.con)
            self.con.execute('''INSERT INTO enrichment_state VALUES ('channel_tags',?,?)
                ON CONFLICT(name) DO UPDATE SET version=excluded.version,updated_at=excluded.updated_at''',
                [self.mapper.version,time.time()])
            self.con.execute('COMMIT')
        except Exception:
            self.con.execute('ROLLBACK');raise
        LOG.info('Channel tags ready in %.2fs (%s host/path pairs)',time.time()-started,dimensions)

    def roll_day(self):
        day, start, _ = bounds()
        with self.lock:
            if day == self.day:
                return
            self.con.execute('DELETE FROM requests WHERE _ts < ?', [start])
            # Only UTC folders intersecting today are relevant, including on rollover.
            cutoff = dt.datetime.fromtimestamp(start, dt.timezone.utc).date().isoformat()
            self.con.execute('DELETE FROM objects WHERE partition_day < ?', [cutoff])
            self.day = day
            self.revision += 1
            self.cache.clear()

    def discover(self, rows):
        if not rows:
            return
        table = pa.Table.from_pylist(rows)
        with self.lock:
            self.con.register('discovered', table)
            try:
                self.con.execute('''INSERT INTO objects (key,etag,size,stamp,partition_day)
                  SELECT key,etag,size,stamp,partition_day FROM discovered
                  ON CONFLICT(key) DO UPDATE SET
                    generation=CASE WHEN objects.etag != excluded.etag OR objects.size != excluded.size
                                    THEN objects.generation+1 ELSE objects.generation END,
                    attempts=CASE WHEN objects.etag != excluded.etag THEN 0 ELSE objects.attempts END,
                    retry_at=CASE WHEN objects.etag != excluded.etag THEN 0 ELSE objects.retry_at END,
                    etag=excluded.etag,size=excluded.size,stamp=excluded.stamp
                  WHERE objects.etag != excluded.etag OR objects.size != excluded.size''')
            finally:
                self.con.unregister('discovered')

    def pending(self, limit):
        with self.lock:
            return self.con.execute('''SELECT key,etag,generation FROM objects
              WHERE generation != processed_generation AND retry_at <= ?
              ORDER BY stamp DESC LIMIT ?''', [time.time(), limit]).fetchall()

    def publish(self, results):
        day, start, _ = bounds()
        self.roll_day()
        incoming, successful, failures = [], [], []
        for key, etag, generation, rows, rejected, outside, error in results:
            if error:
                failures.append((error[:500], time.time() + 90, key, generation))
            else:
                incoming.extend(r for r in rows if r['_ts'] >= start)
                successful.append((key, generation, len(rows), rejected, outside))
                if rejected:
                    LOG.warning('Rejected %s invalid rows in %s', rejected, key)
            if error:
                LOG.warning('Will retry %s: %s', key, error)
        with self.lock:
            additions = sorted({k for row in incoming for k in row if not k.startswith('_')} - set(self.fields))
            for field in additions:
                self.con.execute('ALTER TABLE requests ADD COLUMN ' + quote(field) + ' VARCHAR')
                self.fields.append(field)
            if incoming:
                schema = pa.schema([('_ts', pa.float64()), ('_file', pa.string())] +
                                   [(f, pa.string()) for f in self.fields])
                self.con.register('incoming', pa.Table.from_pylist(incoming, schema=schema))
            try:
                self.con.execute('BEGIN TRANSACTION')
                for key, generation, rows, rejected, outside in successful:
                    previous = self.con.execute('SELECT processed_generation FROM objects WHERE key=?', [key]).fetchone()
                    if previous and previous[0] > 0:
                        self.con.execute('DELETE FROM requests WHERE _file = ?', [key])
                    self.con.execute('''UPDATE objects SET processed_generation=?, rows=?,
                        rejected=?, outside=?, error='', attempts=0, retry_at=0 WHERE key=?''',
                        [generation, rows, rejected, outside, key])
                if incoming:
                    self.con.execute('INSERT INTO requests BY NAME SELECT * FROM incoming')
                for error, retry_at, key, generation in failures:
                    self.con.execute('''UPDATE objects SET error=?,attempts=attempts+1,retry_at=?
                                        WHERE key=? AND generation=?''', [error, retry_at, key, generation])
                self.con.execute('COMMIT')
            except Exception:
                self.con.execute('ROLLBACK')
                raise
            finally:
                if incoming:
                    self.con.unregister('incoming')
            if successful:
                self.revision += 1
                self.cache.clear()

    def status(self):
        with self.lock:
            row = self.con.execute('''SELECT count(*),
                count(*) FILTER (WHERE generation=processed_generation),
                count(*) FILTER (WHERE generation!=processed_generation),
                count(*) FILTER (WHERE error!=''), coalesce(sum(rejected),0),
                coalesce(sum(rows),0), coalesce(sum(outside),0)
                FROM objects''').fetchone()
            result = dict(zip(['discovered_files','processed_files','pending_files','failed_files',
                               'rejected_rows','stored_rows','outside_today_rows'], row))
            _, start, _ = bounds()
            result['current_requests'] = self.con.execute(
                'SELECT count(*) FROM requests WHERE _ts>=? AND _ts<=?', [start,time.time()]).fetchone()[0]
            return result

    def query_range(self, at=None, start=None):
        now = time.time()
        day, midnight, _ = bounds(now)
        end = now if at is None else float(at)
        begin = midnight if start is None else float(start)
        if not (midnight <= begin < end <= now):
            raise ValueError('Choose a time window within today in IST, ending no later than now.')
        return day, begin, end

    def metrics(self, filters, at=None, start=None):
        self.roll_day()
        day, start, now = self.query_range(at, start)
        with self.lock:
            key = ('metrics',self.revision, now if at is not None else int(now // 10), start, json.dumps(filters, sort_keys=True))
            if key not in self.cache:
                result = calculate(self.con, start, now, filters, self.fields)
                result.update(day=day, calculated_at=time.time(), from_ts=start, to_ts_exclusive=now, revision=self.revision)
                self.cache[key] = result
                while len(self.cache) > 32:
                    self.cache.popitem(last=False)
            return self.cache[key]

    def series(self, filters, interval=60, window=0, at=None, start=None):
        self.roll_day()
        if interval not in (60,300,900,3600):
            raise ValueError('Choose a 1, 5, 15 or 60 minute interval.')
        day, midnight, end = self.query_range(at, start)
        if window not in (0, 3600, 10800, 21600):
            raise ValueError('Choose today, last hour, last 3 hours or last 6 hours.')
        begin = max(midnight, math.floor((end-window+19800)/interval)*interval-19800) if window else midnight
        with self.lock:
            key = ('series',self.revision,end if at is not None else int(end//10),begin,interval,json.dumps(filters,sort_keys=True))
            if key not in self.cache:
                result = calculate_series(self.con,begin,end,filters,self.fields,interval)
                result.update(day=day,calculated_at=time.time(),revision=self.revision)
                self.cache[key]=result
                while len(self.cache)>32:
                    self.cache.popitem(last=False)
            return self.cache[key]

    def options(self, field, search, filters):
        with self.lock:
            if field not in self.fields:
                raise ValueError('Choose an available field.')
            clause, params = filter_sql(filters, self.fields)
            _, start, _ = bounds()
            column = quote(field)
            rows = self.con.execute(f'''SELECT {column},count(*) AS n FROM requests
                WHERE _ts >= ? AND _ts <= ? {clause}
                AND {column} IS NOT NULL AND {column} != ''
                AND contains(lower({column}),lower(?))
                GROUP BY {column} ORDER BY n DESC LIMIT 100''',
                [start, time.time(), *params, search[:200]]).fetchall()
            return [{'value': value, 'requests': count} for value, count in rows]

    def channel_series(self,filters,interval=60,window=0,group='mapped_channel',at=None,start=None):
        self.roll_day()
        if interval not in (60,300,900,3600):
            raise ValueError('Choose a 1, 5, 15 or 60 minute interval.')
        if window not in (0,3600,10800,21600):
            raise ValueError('Choose today, last hour, last 3 hours or last 6 hours.')
        if group not in ('mapped_channel','channel_name'):
            raise ValueError('Choose approved channel labels or app channel names.')
        day,midnight,end=self.query_range(at,start)
        begin=max(midnight,math.floor((end-window+19800)/interval)*interval-19800) if window else midnight
        with self.lock:
            key=('channel_series',self.revision,end if at is not None else int(end//10),begin,interval,group,json.dumps(filters,sort_keys=True))
            if key not in self.cache:
                result=calculate_channel_series(self.con,begin,end,filters,self.fields,interval,group)
                result.update(day=day,calculated_at=time.time(),revision=self.revision)
                self.cache[key]=result
                while len(self.cache)>32:self.cache.popitem(last=False)
            return self.cache[key]


    def geo(self,filters,level='state',window=0,at=None,start=None):
        self.roll_day()
        if level not in ('country','state','city'):
            raise ValueError('Choose country, state or city.')
        if window not in (0,3600,10800,21600):
            raise ValueError('Choose today, last hour, last 3 hours or last 6 hours.')
        day,midnight,end=self.query_range(at,start)
        begin=max(midnight,end-window) if window else midnight
        with self.lock:
            key=('geo',self.revision,end if at is not None else int(end//10),begin,level,json.dumps(filters,sort_keys=True))
            if key not in self.cache:
                result=calculate_geo(self.con,begin,end,filters,self.fields,level)
                result.update(day=day,calculated_at=time.time(),revision=self.revision)
                self.cache[key]=result
                while len(self.cache)>32:self.cache.popitem(last=False)
            return self.cache[key]


    def clients(self,filters,window=0,at=None,start=None):
        self.roll_day()
        if window not in (0,3600,10800,21600):
            raise ValueError('Choose today, last hour, last 3 hours or last 6 hours.')
        day,midnight,end=self.query_range(at,start)
        begin=max(midnight,end-window) if window else midnight
        with self.lock:
            key=('clients',self.revision,end if at is not None else int(end//10),begin,json.dumps(filters,sort_keys=True))
            if key not in self.cache:
                result=calculate_clients(self.con,begin,end,filters,self.fields)
                result.update(day=day,calculated_at=time.time(),revision=self.revision)
                self.cache[key]=result
                while len(self.cache)>32:self.cache.popitem(last=False)
            return self.cache[key]


class Pipeline:
    def __init__(self, store, settings):
        self.store, self.settings = store, settings
        self.stop = threading.Event()
        self.state_lock = threading.Lock()
        self.state = {'started_at': time.time(), 'listing': False, 'last_scan': None,
                      'last_scan_ok': None, 'scan_error': '', 'last_ingest': None,
                      'ingest_error': '', 'last_scan_seconds': None}
        self.client = None

    def update(self, **kwargs):
        with self.state_lock:
            self.state.update(kwargs)

    def status(self):
        with self.state_lock:
            return dict(self.state)

    def discover(self):
        last_day = None
        while not self.stop.is_set():
            begin = time.time()
            last_day = bounds()[0]
            self.update(listing=True, scan_error='')
            try:
                if self.client is None:
                    client, self.bucket, self.prefix = connect(self.settings['remote'],
                                                               self.settings['download_workers'])
                    self.client = client
                day, start, _ = bounds()
                self.store.roll_day()

                def shard(item):
                    if self.stop.is_set():
                        return
                    prefix, partition_day = item
                    paginator = self.client.get_paginator('list_objects_v2')
                    for page in paginator.paginate(Bucket=self.bucket, Prefix=prefix):
                        if self.stop.is_set():
                            return
                        rows = []
                        for obj in page.get('Contents', []):
                            key = obj['Key']
                            if not key.endswith('.gz') or obj['Size'] == 0:
                                continue
                            rows.append({'key': key, 'etag': obj['ETag'].strip('"'),
                                         'size': obj['Size'],
                                         'stamp': object_stamp(key, obj['LastModified'].timestamp()),
                                         'partition_day': partition_day.isoformat()})
                        self.store.discover(rows)

                with futures.ThreadPoolExecutor(max_workers=self.settings['listing_workers']) as pool:
                    for task in [pool.submit(shard, item) for item in partitions(start, time.time(), self.prefix)]:
                        task.result()
                self.update(last_scan=time.time(), last_scan_ok=True, scan_error='',
                            last_scan_seconds=round(time.time()-begin, 2))
                last_day = day
                LOG.info('S3 scan completed in %.1fs', time.time()-begin)
            except Exception as exc:
                LOG.exception('S3 discovery failed')
                self.update(last_scan_ok=False, scan_error=f'{type(exc).__name__}: {exc}')
            finally:
                self.update(listing=False)
            # Wake on midnight rather than waiting a whole scan interval.
            for _ in range(max(1, int(self.settings['discovery_seconds']))):
                if self.stop.wait(1) or bounds()[0] != last_day:
                    break

    def fetch(self, item):
        key, etag, generation = item
        rows, rejected, outside = [], 0, 0
        _, start, end = bounds()
        body = None
        try:
            response = self.client.get_object(Bucket=self.bucket, Key=key, IfMatch='"'+etag+'"')
            body = response['Body']
            # Stream the gzip; never put the raw downloads on C: or retain duplicate gz files.
            with gzip.GzipFile(fileobj=body) as stream:
                for line in stream:
                    if self.stop.is_set():
                        raise InterruptedError('Stopping; this file will retry on restart')
                    if not line.strip():
                        continue
                    try:
                        raw = orjson.loads(line)
                        record = normalize(raw) if isinstance(raw, dict) else None
                        if record is None:
                            rejected += 1
                            continue
                        if not start <= record['_ts'] < end:
                            outside += 1
                            continue
                        record['_file'] = key
                        rows.append(record)
                    except (orjson.JSONDecodeError, TypeError, ValueError):
                        rejected += 1
            return key, etag, generation, rows, rejected, outside, ''
        except Exception as exc:
            return key, etag, generation, [], 0, 0, f'{type(exc).__name__}: {exc}'
        finally:
            if body is not None:
                body.close()

    def ingest(self):
        workers = self.settings['download_workers']
        with futures.ThreadPoolExecutor(max_workers=workers) as pool:
            while not self.stop.is_set():
                try:
                    self.store.roll_day()
                    pending = self.store.pending(workers * 4) if self.client is not None else []
                    if not pending:
                        self.stop.wait(1)
                        continue
                    tasks = [pool.submit(self.fetch, item) for item in pending]
                    batch = []
                    for task in futures.as_completed(tasks):
                        if self.stop.is_set():
                            break
                        batch.append(task.result())
                        if len(batch) >= workers:
                            self.store.publish(batch)
                            batch = []
                            self.update(last_ingest=time.time(), ingest_error='')
                    if batch and not self.stop.is_set():
                        self.store.publish(batch)
                        self.update(last_ingest=time.time(), ingest_error='')
                except Exception as exc:
                    LOG.exception('Ingestion failed; retrying without marking files complete')
                    self.update(ingest_error=f'{type(exc).__name__}: {exc}')
                    self.stop.wait(10)


class InstanceLock:
    def __enter__(self):
        import msvcrt
        self.file = (ROOT / 'data' / 'instance.lock').open('a+b')
        self.file.seek(0)
        if not self.file.read(1):
            self.file.write(b'0'); self.file.flush()
        self.file.seek(0)
        try:
            msvcrt.locking(self.file.fileno(), msvcrt.LK_NBLCK, 1)
        except OSError:
            self.file.close()
            raise RuntimeError('Live Dash is already running. Use its existing browser page.') from None
        return self

    def __exit__(self, *_):
        import msvcrt
        self.file.seek(0)
        msvcrt.locking(self.file.fileno(), msvcrt.LK_UNLCK, 1)
        self.file.close()


def serve(settings, offline=False):
    stop_path = ROOT / 'data' / 'stop.request'
    stop_path.unlink(missing_ok=True)
    store = Store(ROOT / 'data' / 'today.duckdb', settings)
    pipeline = Pipeline(store, settings)
    port = settings['port']

    class Handler(BaseHTTPRequestHandler):
        def log_message(self, *_):
            pass

        def send(self, payload, code=200, content_type='application/json; charset=utf-8'):
            raw = payload if isinstance(payload, bytes) else orjson.dumps(payload)
            self.send_response(code)
            self.send_header('Content-Type', content_type)
            self.send_header('Content-Length', str(len(raw)))
            self.send_header('Cache-Control', 'no-store')
            self.send_header('X-Content-Type-Options', 'nosniff')
            self.send_header('Referrer-Policy', 'no-referrer')
            self.send_header('Content-Security-Policy', "default-src 'self'; script-src 'self'; style-src 'self'; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'")
            self.end_headers()
            try:
                self.wfile.write(raw)
            except (BrokenPipeError, ConnectionResetError, ConnectionAbortedError):
                pass

        def do_GET(self):
            if self.headers.get('Host') not in {f'127.0.0.1:{port}', f'localhost:{port}'}:
                self.send({'error': 'Local access only'}, 403)
                return
            if self.headers.get('Origin') not in {None, f'http://127.0.0.1:{port}', f'http://localhost:{port}'}:
                self.send({'error': 'Cross-origin requests are not allowed'}, 403)
                return
            url = urlsplit(self.path)
            args = parse_qs(url.query)
            try:
                filters = json.loads(args.get('filters', ['[]'])[0])
                if url.path == '/api/status':
                    status = {**pipeline.status(), **store.status(), 'day': bounds()[0],
                              'server_time': time.time(), 'fields': store.fields,
                              'refresh_seconds': settings['refresh_seconds'], 'offline': offline,
                              'channel_mapping':store.mapper.metadata()}
                    status['backfill_complete'] = (status['last_scan_ok'] is True and
                        status['pending_files'] == 0 and status['rejected_rows'] == 0 and
                        status['last_scan'] >= bounds()[1] and not status['ingest_error'])
                    self.send(status)
                elif url.path == '/api/metrics':
                    self.send(store.metrics(filters,args.get('at',[None])[0],args.get('from',[None])[0]))
                elif url.path == '/api/series':
                    self.send(store.series(filters,int(args.get('interval',['60'])[0]),
                        int(args.get('window',['0'])[0]),args.get('at',[None])[0],args.get('from',[None])[0]))
                elif url.path == '/api/options':
                    self.send({'values': store.options(args.get('field',[''])[0],
                                                       args.get('search',[''])[0], filters)})
                elif url.path == '/api/channel-series':
                    self.send(store.channel_series(filters,int(args.get('interval',['60'])[0]),
                        int(args.get('window',['0'])[0]),args.get('group',['mapped_channel'])[0],
                        args.get('at',[None])[0],args.get('from',[None])[0]))
                elif url.path == '/api/geo':
                    self.send(store.geo(filters,args.get('level',['state'])[0],int(args.get('window',['0'])[0]),
                        args.get('at',[None])[0],args.get('from',[None])[0]))
                elif url.path == '/api/clients':
                    self.send(store.clients(filters,int(args.get('window',['0'])[0]),
                        args.get('at',[None])[0],args.get('from',[None])[0]))
                elif url.path == '/health':
                    self.send({'ok': True, 'service': 'Live Dash', 'pid': os.getpid()})
                elif url.path == '/comparison':
                    report = ROOT / 'data' / 'comparison' / 'comparison.html'
                    if report.exists():
                        self.send(report.read_bytes(),content_type='text/html; charset=utf-8')
                    else:
                        self.send({'error':'No Grafana comparison snapshot is available yet.'},404)
                elif url.path in ('/', '/app.js', '/chart.js', '/channel-charts.js', '/geo-charts.js', '/client-charts.js', '/style.css'):
                    name = {'/':'index.html', '/app.js':'app.js', '/chart.js':'chart.js', '/channel-charts.js':'channel-charts.js', '/geo-charts.js':'geo-charts.js', '/client-charts.js':'client-charts.js', '/style.css':'style.css'}[url.path]
                    mime = {'index.html':'text/html', 'app.js':'text/javascript', 'chart.js':'text/javascript', 'channel-charts.js':'text/javascript', 'geo-charts.js':'text/javascript', 'client-charts.js':'text/javascript', 'style.css':'text/css'}[name]
                    self.send((ROOT / 'web' / name).read_bytes(), content_type=mime+'; charset=utf-8')
                else:
                    self.send({'error':'Not found'},404)
            except (ValueError, TypeError, json.JSONDecodeError) as exc:
                self.send({'error':str(exc)},400)
            except Exception:
                LOG.exception('Request failed')
                self.send({'error':'Could not load data. See logs/live-dash.log and retry.'},500)

    server = ThreadingHTTPServer(('127.0.0.1', port), Handler)
    server.daemon_threads = True
    threads = []
    if not offline:
        for method in (pipeline.discover, pipeline.ingest):
            thread = threading.Thread(target=method, daemon=True)
            thread.start(); threads.append(thread)
    (ROOT / 'data' / 'server.pid').write_text(str(os.getpid()))
    LOG.info('Serving http://127.0.0.1:%s (today in IST)', port)
    print(f'Live Dash: http://127.0.0.1:{port}', flush=True)

    def stop(*_):
        pipeline.stop.set()
        threading.Thread(target=server.shutdown, daemon=True).start()

    signal.signal(signal.SIGINT, stop)
    signal.signal(signal.SIGTERM, stop)
    def watch_stop():
        while not pipeline.stop.wait(0.5):
            if stop_path.exists():
                stop_path.unlink(missing_ok=True)
                stop()
                break
    threading.Thread(target=watch_stop, daemon=True).start()
    try:
        server.serve_forever(poll_interval=0.5)
    finally:
        pipeline.stop.set()
        server.server_close()
        for thread in threads:
            thread.join(timeout=40)
        # Threads are daemonized; don't close a connection still in use.
        if not any(thread.is_alive() for thread in threads):
            with store.lock:
                store.con.execute('CHECKPOINT')
                store.con.close()
        (ROOT / 'data' / 'server.pid').unlink(missing_ok=True)


if __name__ == '__main__':
    parser = argparse.ArgumentParser()
    parser.add_argument('--offline', action='store_true', help='UI/database only; no S3 calls')
    args = parser.parse_args()
    for folder in ('data','logs'):
        (ROOT / folder).mkdir(exist_ok=True)
    from logging.handlers import RotatingFileHandler
    logging.basicConfig(level=logging.INFO,
        handlers=[RotatingFileHandler(ROOT / 'logs' / 'live-dash.log',maxBytes=2_000_000,backupCount=3),
                  logging.StreamHandler()],
        format='%(asctime)s %(levelname)s %(message)s')
    settings = json.loads((ROOT / 'settings.json').read_text(encoding='utf-8-sig'))
    with InstanceLock():
        serve(settings, args.offline)
