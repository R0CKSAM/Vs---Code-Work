"""Local, append-history VOD metadata; catalogue imports never rewrite request logs."""
import csv
import hashlib
import html
import io
import json
import re
import sqlite3
import threading
import time
import zipfile
from contextlib import contextmanager
from pathlib import Path

DEFAULT_HOST = 'veto-vod.akamaized.net'
MAX_FILE = 20 * 1024 * 1024
ALIASES = {
    'video_key': {'video_key', 'vod_key', 'videokey', 'content_code'},
    'title': {'title', 'video_title', 'content_title', 'report_title', 'reporting_title'},
    'category': {'category', 'category_name', 'video_category'},
    'host': {'host', 'req_host', 'reqhost', 'cdn_host'},
    'published_at': {'publish_date', 'published_at', 'publication_date'},
    'modified_at': {'modified_date', 'modified_at', 'updated_at'},
}


def clean(value):
    text = '' if value is None else str(value).strip()
    for _ in range(2):
        text = html.unescape(text)
    return '' if text.lower() in {'', 'unknown', 'null', 'none', 'undefined', 'n/a', '-'} else text


def parse_export(payload, filename, default_host=DEFAULT_HOST):
    if not payload or len(payload) > MAX_FILE:
        raise ValueError('Choose a non-empty CSV or XLSX catalogue smaller than 20 MB.')
    extension = Path(filename).suffix.lower()
    # BetaCMS sends UTF-8 CSV with an .xls suffix. Accept that verified format,
    # but reject binary legacy workbooks rather than interpreting arbitrary bytes.
    if extension == '.csv' or (extension == '.xls' and payload.lstrip(b'\xef\xbb\xbf \r\n').startswith((b'category_name', b'"category_name', b'video_key', b'vod_key'))):
        try:
            text = payload.decode('utf-8-sig')
        except UnicodeDecodeError:
            raise ValueError('Save the catalogue as UTF-8 CSV or XLSX.') from None
        try:
            dialect = csv.Sniffer().sniff(text[:8192], delimiters=',;\t')
        except csv.Error:
            dialect = csv.excel
        values = csv.reader(io.StringIO(text), dialect)
    elif extension == '.xlsx':
        try:
            with zipfile.ZipFile(io.BytesIO(payload)) as archive:
                if sum(f.file_size for f in archive.infolist()) > 100 * 1024 * 1024:
                    raise ValueError('The expanded workbook is too large. Export a CSV instead.')
            from openpyxl import load_workbook
            workbook = load_workbook(io.BytesIO(payload), read_only=True, data_only=True)
            # CMS/workbook data must be on the first sheet, with headers in row 1.
            values = workbook.worksheets[0].iter_rows(values_only=True)
        except (zipfile.BadZipFile, KeyError):
            raise ValueError('This is not a valid XLSX workbook.') from None
    else:
        raise ValueError('Choose CSV, XLSX or the CMS XLS text export. Binary legacy XLS is not supported.')
    try:
        header = next(values, None)
        if not header:
            raise ValueError('The catalogue has no header row.')
        names = [re.sub(r'[^a-z0-9]+', '_', str(v or '').strip().lower()).strip('_') for v in header]
        columns = {field: next((i for i, name in enumerate(names) if name in aliases), None)
                   for field, aliases in ALIASES.items()}
        if columns['video_key'] is None or columns['title'] is None:
            raise ValueError('Missing Video Key and/or Title columns. Use the CMS video catalogue export with headers on the first row.')
        records = {}
        for line, row in enumerate(values, 2):
            if line > 100002:
                raise ValueError('A catalogue import supports up to 100,000 rows.')
            if not any(clean(v) for v in row):
                continue
            item = {k: clean(row[i]) if i is not None and i < len(row) else '' for k, i in columns.items()}
            item['host'] = (item['host'] or default_host).lower()
            if not re.fullmatch(r'[a-z0-9.-]+(?::[0-9]{1,5})?', item['host']):
                raise ValueError(f'Invalid CDN host at row {line}.')
            if not re.fullmatch(r'[A-Za-z0-9_-]{2,128}', item['video_key']) or not item['title']:
                raise ValueError(f'Row {line} needs a valid video key and a non-empty title.')
            if any(len(v) > 4096 for v in item.values()):
                raise ValueError(f'Row {line} contains an excessively long metadata value.')
            identity = item['host'], item['video_key']
            if identity in records and records[identity] != item:
                raise ValueError(f'Conflicting rows for video key {item["video_key"]}. Resolve duplicates before importing.')
            records[identity] = item
        if not records:
            raise ValueError('No usable videos were found. The existing catalogue was kept.')
        return list(records.values()), columns['category'] is not None
    finally:
        if extension == '.xlsx' and 'workbook' in locals():
            workbook.close()


class Catalogue:
    def __init__(self, path):
        self.path = Path(path)
        self.path.parent.mkdir(parents=True, exist_ok=True)
        self.lock = threading.RLock()
        with self.connect() as con:
            con.executescript('''
              PRAGMA journal_mode=WAL;
              CREATE TABLE IF NOT EXISTS imports (
                id INTEGER PRIMARY KEY, imported_at REAL, actor TEXT, source TEXT,
                filename TEXT, sha256 TEXT, rows INTEGER, changed INTEGER, has_category INTEGER);
              CREATE TABLE IF NOT EXISTS current (
                host TEXT, video_key TEXT, title TEXT, category TEXT,
                published_at TEXT, modified_at TEXT, first_seen REAL, last_seen REAL,
                version INTEGER, import_id INTEGER, PRIMARY KEY(host,video_key));
              CREATE TABLE IF NOT EXISTS history (
                id INTEGER PRIMARY KEY, host TEXT, video_key TEXT, title TEXT, category TEXT,
                published_at TEXT, modified_at TEXT, observed_at REAL, version INTEGER, import_id INTEGER);
              CREATE INDEX IF NOT EXISTS history_asset ON history(host,video_key,version);
            ''')

    @contextmanager
    def connect(self):
        con = sqlite3.connect(self.path, timeout=15)
        con.row_factory = sqlite3.Row
        try:
            with con:
                yield con
        finally:
            con.close()

    def ingest(self, payload, filename, actor, source='Uploaded catalogue'):
        records, has_category = parse_export(payload, filename)
        now = time.time()
        with self.lock, self.connect() as con:
            con.execute('BEGIN IMMEDIATE')
            import_id = con.execute('INSERT INTO imports(imported_at,actor,source,filename,sha256,rows,changed,has_category) VALUES (?,?,?,?,?,?,0,?)',
                                    (now, actor, source, Path(filename).name[:200], hashlib.sha256(payload).hexdigest(), len(records), has_category)).lastrowid
            changed = 0
            fields = ('title', 'category', 'published_at', 'modified_at')
            for item in records:
                host, key = item['host'], item['video_key']
                old = con.execute('SELECT * FROM current WHERE host=? AND video_key=?', (host, key)).fetchone()
                # An incomplete export does not erase known category/date metadata.
                if old:
                    for field in fields:
                        if not item[field]:
                            item[field] = old[field]
                different = not old or any(item[f] != old[f] for f in fields)
                version = (old['version'] if old else 0) + int(different)
                if different:
                    changed += 1
                    con.execute('INSERT INTO history(host,video_key,title,category,published_at,modified_at,observed_at,version,import_id) VALUES (?,?,?,?,?,?,?,?,?)',
                                (host, key, *(item[f] for f in fields), now, version, import_id))
                con.execute('INSERT INTO current VALUES (?,?,?,?,?,?,?,?,?,?) ON CONFLICT(host,video_key) DO UPDATE SET title=excluded.title,category=excluded.category,published_at=excluded.published_at,modified_at=excluded.modified_at,last_seen=excluded.last_seen,version=excluded.version,import_id=excluded.import_id',
                            (host, key, *(item[f] for f in fields), old['first_seen'] if old else now, now, version, import_id))
            con.execute('UPDATE imports SET changed=? WHERE id=?', (changed, import_id))
        return {'import_id': import_id, 'rows': len(records), 'changed': changed, 'has_category': has_category, 'imported_at': now}

    def snapshot(self):
        with self.lock, self.connect() as con:
            return [dict(r) for r in con.execute('SELECT host,video_key,title,category,version,last_seen FROM current')]

    def status(self):
        with self.lock, self.connect() as con:
            count = con.execute('SELECT count(*),sum(category!=\'\') FROM current').fetchone()
            last = con.execute('SELECT * FROM imports ORDER BY id DESC LIMIT 1').fetchone()
            return {'videos': count[0], 'categorized': count[1] or 0, 'last_import': dict(last) if last else None,
                    'storage': 'Live Dash/data/vod/catalogue.sqlite', 'scope': 'Imported catalogue snapshots; absent rows are retained, not deleted.'}

    def history(self, host, key):
        with self.lock, self.connect() as con:
            return [dict(r) for r in con.execute('SELECT title,category,observed_at,version FROM history WHERE host=? AND video_key=? ORDER BY version DESC', (host, key))]
