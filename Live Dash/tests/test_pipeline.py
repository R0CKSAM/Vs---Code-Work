import gzip
import io
import json
from pathlib import Path
import sys
import tempfile
import time
import unittest

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))
from app import Store, Pipeline
from metrics import bounds, normalize
from source import partitions
from metrics import calculate_series

SETTINGS = {'memory_limit':'256MB','threads':1,'download_workers':2}


def record(stamp, device, session, ip, ua, path, status='200', channel='x'):
    return normalize({'reqTimeSec':str(stamp),'queryStr':f'device_id={device}&session_id={session}&channel_name={channel}',
                      'reqHost':'test.example','cliIP':ip,'UA':ua,'reqPath':path,'statusCode':status})


class PipelineChecks(unittest.TestCase):
    def setUp(self):
        (ROOT/'data').mkdir(exist_ok=True)
        self.temp = tempfile.TemporaryDirectory(dir=ROOT/'data')
        self.path = Path(self.temp.name)/'test.duckdb'
        self.store = Store(self.path, SETTINGS)
        self.now = time.time()-5
        self.rows = [
            record(self.now,'A','s1','1','ua1','/x/chunk-1.ts'),
            record(self.now,'A','s1','1','ua1','/x/chunk_2.ts','206'),
            record(self.now,'A','s2','2','ua2','/x/chunk-3.ts'),
            record(self.now,'B','s3','1','ua3','/x/chunk-4.ts',channel=''),
            record(self.now,'C','s3','3','ua4','/master.m3u8','404'),
            record(self.now,'','','4','ua5','/main.m3u8','500'),
            record(self.now,'A','s2','2','ua2','/x/chunk-5.ts','404')]
        for row in self.rows:
            row['_file']='one.gz'
        self.store.discover([{'key':'one.gz','etag':'a','size':100,'stamp':self.now,'partition_day':bounds()[0]}])
        self.store.publish([('one.gz','a',1,self.rows,0,0,'')])

    def tearDown(self):
        self.store.con.close()
        self.temp.cleanup()

    def test_all_nine_and_segment_rules(self):
        m=self.store.metrics([])
        expected={'devices':3,'sessions':3,'ips':4,'new_devices':2,'returning_devices':1,
                  'ip_ua_sessions':5,'views':2,'hours':0.01,'avg_minutes':0.15}
        for key,value in expected.items(): self.assertEqual(m[key],value,key)

    def test_filters_scope_all_cards_and_empty_average(self):
        m=self.store.metrics([{'field':'cliIP','op':'=','value':'1'}])
        self.assertEqual((m['devices'],m['new_devices'],m['returning_devices'],m['avg_minutes']),(2,2,0,0.2))
        m=self.store.metrics([{'field':'statusCode','op':'=','value':'500'}])
        self.assertEqual((m['devices'],m['sessions'],m['views']),(0,0,1))
        self.assertIsNone(m['avg_minutes'])
        self.assertEqual(len(self.store.options('statusCode','',[])),4)

    def test_duration_all_http_and_success_only_share_segment_and_filter_rules(self):
        rows=[record(self.now,'','','error-ip','ua','/x/chunk-99.ts',str(code))
              for code in (301,404,500) for _ in range(200)]
        rows += [record(self.now,'','','error-ip','ua',path,'500')
                 for path in ('/x/chunk.ts','/x/master.m3u8','/x/chunk-9.ts.bak')]
        for row in rows:row['_file']='errors.gz'
        self.store.discover([{'key':'errors.gz','etag':'b','size':100,'stamp':self.now,'partition_day':bounds()[0]}])
        self.store.publish([('errors.gz','b',1,rows,0,0,'')])
        m=self.store.metrics([])
        self.assertEqual(m['hours_all_http'],1.01)
        self.assertEqual(m['hours_200_206'],m['hours'])
        self.assertEqual(m['hours_200_206'],0.01)
        self.assertEqual((m['eligible_segments_all_http'],m['eligible_segments']),(605,4))
        m=self.store.metrics([{'field':'statusCode','op':'=','value':'500'}])
        self.assertEqual((m['hours_all_http'],m['hours_200_206']),(0.33,0))
        m=self.store.metrics([{'field':'cliIP','op':'=','value':'absent'}])
        self.assertEqual((m['hours_all_http'],m['hours_200_206']),(0,0))

    def test_idempotent_files_changed_file_and_restart(self):
        self.store.publish([('one.gz','a',1,self.rows,0,0,'')])
        self.assertEqual(self.store.metrics([])['matched_requests'],7)
        self.store.discover([{'key':'one.gz','etag':'b','size':101,'stamp':self.now,'partition_day':bounds()[0]}])
        self.assertEqual(self.store.pending(1)[0][2],2)
        self.store.publish([('one.gz','b',2,self.rows[:1],0,0,'')])
        self.assertEqual(self.store.metrics([])['matched_requests'],1)
        self.store.con.close()
        self.store=Store(self.path,SETTINGS)
        self.assertFalse(self.store.pending(1))
        self.assertEqual(self.store.metrics([])['matched_requests'],1)

    def test_failed_file_is_not_marked_complete(self):
        self.store.discover([{'key':'two.gz','etag':'a','size':10,'stamp':self.now,'partition_day':bounds()[0]}])
        self.store.publish([('two.gz','a',1,[],0,0,'Corrupt gzip')])
        s=self.store.status()
        self.assertEqual((s['pending_files'],s['failed_files']), (1,1))
        self.assertEqual(self.store.metrics([])['matched_requests'],7)

    def test_injection_and_numeric_validation(self):
        with self.assertRaises(ValueError): self.store.metrics([{'field':'UA);drop table requests;--','op':'=','value':'x'}])
        with self.assertRaises(ValueError): self.store.metrics([{'field':'bytes','op':'>','value':'nan'}])
        m=self.store.metrics([{'field':'reqHost','op':'=','value':"' OR 1=1 --"}])
        self.assertEqual(m['matched_requests'],0)

    def test_day_boundary_and_utc_partition_selection(self):
        import datetime as dt
        start=dt.datetime.fromisoformat('2026-12-02T18:30:00+00:00').timestamp()
        ps=partitions(start,start+3600,'logs')
        self.assertTrue(all('/12/02/' in p for p,_ in ps))
        ps=partitions(start,start+10*3600,'logs')
        self.assertEqual({str(d) for _,d in ps},{'2026-12-02','2026-12-03'})
        self.assertEqual(bounds(start)[0],'2026-12-03')
        self.store.con.execute('UPDATE requests SET _ts=?',[bounds()[1]-1])
        self.store.cache.clear()
        self.assertEqual(self.store.metrics([])['matched_requests'],0)

    def test_encoded_parameters_and_invalid_timestamp(self):
        r=normalize({'reqTimeSec':'1796300000','queryStr':'?DEVICE_ID=hello%20world&channel_name=India+TV'})
        self.assertEqual((r['device_id'],r['channel_name']),('hello world','India TV'))
        self.assertIsNone(normalize({'reqTimeSec':'nan'}))

    def test_fetch_reads_gzip_filters_today_and_rejects_malformed(self):
        today={'reqTimeSec':str(self.now),'reqPath':'/a-1.ts'}
        old={'reqTimeSec':str(bounds()[1]-1),'reqPath':'/a-1.ts'}
        raw=(json.dumps(today)+'\n{bad}\n'+json.dumps(old)+'\n').encode()
        class Client:
            def get_object(self,**kwargs): return {'Body':io.BytesIO(gzip.compress(raw))}
        pipeline=Pipeline(self.store,SETTINGS);pipeline.client=Client();pipeline.bucket='fake'
        result=pipeline.fetch(('three.gz','x',1))
        self.assertEqual((len(result[3]),result[4],result[5],result[6]),(1,1,1,''))

    def test_time_series_deduplicates_whole_bucket_and_keeps_gaps(self):
        start=bounds()[1]+600
        self.store.con.execute('UPDATE requests SET _ts=?',[start+1])
        extra=record(start+61,'A','s1','1','ua1','/x/chunk-6.ts')
        extra['_file']='series.gz'
        self.store.discover([{'key':'series.gz','etag':'a','size':100,'stamp':start+61,'partition_day':bounds()[0]}])
        self.store.publish([('series.gz','a',1,[extra],0,0,'')])
        minute=calculate_series(self.store.con,start-60,start+120,[],self.store.fields,60)
        self.assertEqual([p['users'] for p in minute['points']],[None,4,1])
        five=calculate_series(self.store.con,start,start+300,[],self.store.fields,300)
        self.assertEqual(five['points'][0]['users'],4)
        self.assertNotEqual(five['points'][0]['users'],sum(p['users'] or 0 for p in minute['points']))
        filtered=calculate_series(self.store.con,start,start+90,[{'field':'statusCode','op':'=','value':'500'}],self.store.fields,60)
        self.assertEqual([p['users'] for p in filtered['points']],[1,None])
        self.assertTrue(filtered['points'][-1]['partial'])
        hourly=calculate_series(self.store.con,bounds()[1],bounds()[1]+3600,[],self.store.fields,3600)
        self.assertEqual(hourly['points'][0]['time'],bounds()[1])

    def test_comparison_window_and_series_validation(self):
        m=self.store.metrics([],at=self.now-1)
        self.assertEqual(m['matched_requests'],0)
        for kwargs in ({'at':time.time()+600},{'start':bounds()[1]-1}):
            with self.assertRaises(ValueError):self.store.metrics([],**kwargs)
        with self.assertRaises(ValueError):self.store.series([],interval=0,window=3600)
        with self.assertRaises(ValueError):self.store.series([],window=99)


if __name__=='__main__': unittest.main(verbosity=2)
