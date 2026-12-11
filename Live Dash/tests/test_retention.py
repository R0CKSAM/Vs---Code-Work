import datetime as dt
import gzip
import io
import json
from pathlib import Path
import sys
import tempfile
import time
import unittest
from unittest.mock import patch

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))
from app import Store, Pipeline
from metrics import bounds, retention_bounds, normalize
from access import AccessStore
from webserver import create_app

SETTINGS = {'threads': 1, 'memory_limit': '256MB', 'download_workers': 1, 'retention_days': 7}


class RetentionChecks(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.path = Path(self.temp.name) / 'requests.duckdb'
        self.store = Store(self.path, SETTINGS)
        self.day, self.start, self.end = bounds()
        self.now = time.time() - 2
        self.cutoff = self.start - 6 * 86400

    def tearDown(self):
        self.store.con.close()
        self.temp.cleanup()

    def add(self, key, stamps_ips, device='device'):
        rows = []
        for i, (stamp, ip) in enumerate(stamps_ips):
            row = normalize({'reqTimeSec': str(stamp), 'cliIP': ip, 'UA': 'Fixture UA',
                'queryStr': f'device_id={device}&session_id=s{i}&channel_name=Fixture',
                'reqHost': 'stream.example.test', 'reqPath': '/live/chunk_1.ts', 'statusCode': '200',
                'country': 'IN', 'state': 'Test state', 'city': 'Test city'})
            row['_file'] = key
            rows.append(row)
        partition = dt.datetime.fromtimestamp(stamps_ips[0][0], dt.timezone.utc).date().isoformat()
        self.store.discover([{'key': key, 'etag': 'e', 'size': 10, 'stamp': stamps_ips[-1][0], 'partition_day': partition}])
        self.store.publish([(key, 'e', 1, rows, 0, 0, '')])

    def test_exact_weekly_distinct_and_all_query_scopes(self):
        self.add('yesterday.gz', [(self.start-100, 'same-ip'), (self.start-50, 'yesterday-only')])
        self.add('today.gz', [(self.now-1, 'same-ip')])
        yesterday = self.store.metrics([], at=self.start, start=self.start-86400)
        today = self.store.metrics([])
        week = self.store.metrics([], start=self.cutoff)
        self.assertEqual((yesterday['ips'], today['ips'], week['ips']), (2, 1, 2))
        self.assertEqual(week['matched_requests'], 3)
        self.assertEqual(self.store.clients([], start=self.cutoff)['totals']['unique_cliip'], 2)
        self.assertEqual(self.store.networks([], start=self.cutoff)['totals']['unique_cliip'], 2)
        self.assertEqual(self.store.geo([], start=self.cutoff)['totals']['unique_ips'], 2)
        values = self.store.options('cliIP', '', [], at=self.start, start=self.start-86400)
        self.assertEqual({v['value'] for v in values}, {'same-ip', 'yesterday-only'})
        self.assertEqual(len(self.store.options('cliIP', '', [])), 1)
        source = self.store.source_panels([], start=self.cutoff)
        self.assertEqual(source['from_ts'], self.cutoff)
        points = self.store.series([], interval=3600, at=self.start, start=self.start-86400)
        self.assertEqual(points['from_ts'], self.start-86400)
        self.assertEqual(points['day'], bounds(self.start-1)[0])

    def test_retention_boundary_inventory_restart_and_other_tables(self):
        self.add('boundary.gz', [(self.cutoff, 'edge'), (self.cutoff-0.001, 'expired')])
        self.assertEqual(self.store.metrics([], start=self.cutoff)['ips'], 1)
        self.store.con.execute("CREATE TABLE protected_marker(value INTEGER)")
        self.store.con.execute('INSERT INTO protected_marker VALUES (42)')
        self.store.con.execute("INSERT INTO requests(_ts,_file,cliIP) VALUES (?,?,?)", [self.cutoff-1,'old.gz','old'])
        old_partition = (dt.datetime.fromtimestamp(self.cutoff, dt.timezone.utc).date()-dt.timedelta(days=1)).isoformat()
        self.store.discover([{'key': 'expired.gz', 'etag': 'old', 'size': 1, 'stamp': self.cutoff-86400, 'partition_day': old_partition}])
        self.store.day = ''
        self.store.roll_day()
        self.assertEqual(self.store.con.execute('SELECT count(*) FROM requests').fetchone()[0], 1)
        self.assertEqual(self.store.con.execute('SELECT key FROM objects').fetchall(), [('boundary.gz',)])
        self.assertEqual(self.store.con.execute('SELECT * FROM protected_marker').fetchone()[0], 42)
        self.store.con.close()
        self.store = Store(self.path, SETTINGS)
        self.assertFalse(self.store.pending(10))
        self.assertEqual(self.store.metrics([], start=self.cutoff)['ips'], 1)
        self.assertEqual(self.store.status()['retention_days'], 7)

    def test_midnight_expires_one_day_only(self):
        self.add('oldest.gz', [(self.cutoff+30,'oldest')])
        self.add('recent.gz', [(self.start-30,'recent')])
        original_bounds = bounds
        tomorrow = self.start + 86400 + 30
        fake = lambda now=None: original_bounds(tomorrow if now is None else now)
        with patch('metrics.bounds', side_effect=fake), patch('app.bounds', side_effect=fake), patch('app.time.time', return_value=tomorrow):
            self.store.roll_day()
            self.assertEqual(self.store.con.execute('SELECT cliIP FROM requests').fetchall(), [('recent',)])
            self.assertEqual(self.store.metrics([], start=self.cutoff+86400)['ips'], 1)

    def test_failed_cleanup_rolls_back_and_retries(self):
        self.store.con.execute("INSERT INTO requests(_ts,_file,cliIP) VALUES (?,?,?)", [self.cutoff-1,'expired.gz','old'])
        original = self.store.con
        class FailingCleanup:
            def execute(self, sql, *args):
                if sql.startswith('DELETE FROM objects'):
                    raise RuntimeError('Simulated cleanup interruption')
                return original.execute(sql, *args)
        self.store.day = ''
        self.store.con = FailingCleanup()
        try:
            with self.assertRaisesRegex(RuntimeError, 'cleanup interruption'):
                self.store.roll_day()
        finally:
            self.store.con = original
        self.assertEqual(self.store.day, '')
        self.assertEqual(original.execute('SELECT count(*) FROM requests').fetchone()[0], 1)
        self.store.roll_day()
        self.assertEqual(original.execute('SELECT count(*) FROM requests').fetchone()[0], 0)
        self.assertEqual(self.store.status()['last_cleanup_removed'], 1)

    def test_fetch_accepts_retained_history_and_rejects_expired_future(self):
        rows = [{'reqTimeSec': str(t), 'reqPath': '/chunk_1.ts'} for t in (self.cutoff,self.now,self.cutoff-1,self.end)]
        payload = ('\n'.join(json.dumps(r) for r in rows)+'\n{bad}\n').encode()
        class Client:
            def get_object(self, **kwargs):
                return {'Body': io.BytesIO(gzip.compress(payload))}
        pipeline = Pipeline(self.store, SETTINGS)
        pipeline.client = Client()
        pipeline.bucket = 'fixture'
        result = pipeline.fetch(('fixture.gz','e',1))
        self.assertEqual((len(result[3]),result[4],result[5],result[6]), (2,1,2,''))

    def test_invalid_dates_and_retention_configuration(self):
        for days in (0,32,True,7.5):
            with self.assertRaises(ValueError):
                retention_bounds(days)
        for args in ({'start': self.cutoff-1}, {'start': float('nan')}, {'at': float('inf')}, {'at': time.time()+60}):
            with self.assertRaises(ValueError):
                self.store.metrics([], **args)

    def test_http_history_and_options_with_existing_accounts(self):
        self.add('old.gz', [(self.start-30,'history-ip')])
        access = AccessStore(Path(self.temp.name)/'access.sqlite')
        access.create('retention@example.test','Test user','FixturePassword123','viewer',must_change=False)
        pipeline = Pipeline(self.store, SETTINGS)
        web = create_app(ROOT,self.store,pipeline,access,{'refresh_seconds':30},offline=True,
                         catalogue_path=Path(self.temp.name)/'catalogue.sqlite')
        client = web.test_client()
        response = client.post('/api/auth/login', json={'email':'retention@example.test','password':'FixturePassword123'},headers={'Origin':'http://localhost'})
        self.assertEqual(response.status_code,200)
        q = {'from':self.start-86400,'at':self.start}
        m = client.get('/api/metrics',query_string=q)
        self.assertEqual((m.status_code,m.json['ips']), (200,1))
        options = client.get('/api/options',query_string={**q,'field':'cliIP'})
        self.assertEqual(options.json['values'][0]['value'], 'history-ip')
        self.assertEqual(client.get('/api/status').json['retention_days'],7)
        self.assertEqual(client.get('/range.js').status_code,200)
        self.assertEqual(access.users()[0]['email'],'retention@example.test')
        access.close()


if __name__ == '__main__':
    unittest.main(verbosity=2)
