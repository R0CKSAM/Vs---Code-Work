"""Source panel calculations use isolated CDN fixtures, never the live lake."""
import sys
import unittest
from pathlib import Path

ROOT=Path(__file__).resolve().parents[1]
sys.path.insert(0,str(ROOT))
sys.path.insert(0,str(Path(__file__).parent))
import test_pipeline as fixtures
from source_panels import calculate_source_panels


class SourcePanelChecks(unittest.TestCase):
    setUp=fixtures.PipelineChecks.setUp
    tearDown=fixtures.PipelineChecks.tearDown

    def test_summary_uses_success_numbered_segments_and_channel_denominator(self):
        self.store.con.execute("UPDATE requests SET bytes='100'")
        result=self.store.source_panels([])
        self.assertEqual(result['summary'],{'hours':0.01,'avg_minutes':0.15,
                         'segments':4,'bandwidth_bytes':400,'requests':7})
        extra=fixtures.record(self.now,'','','','ua','/chunk.ts')
        extra['bytes']='50';extra['_file']='extra.gz'
        self.store.publish([('extra.gz','1',1,[extra],0,0,'')])
        result=self.store.source_panels([])
        self.assertEqual(result['summary']['segments'],4)
        self.assertEqual(result['summary']['bandwidth_bytes'],450)

    def test_five_minute_sums_are_not_distinct_and_omit_incomplete_buckets(self):
        self.store.con.execute('DELETE FROM requests')
        start=int(self.now//300)*300-900
        rows=[]
        for i in range(9):
            for path in ['/master.m3u8','/segment_1.ts']:
                row=fixtures.record(start+i*60+1,'same-device','same-session','same-ip','same-ua',path)
                row['_file']='minutes.gz';rows.append(row)
        self.store.publish([('minutes.gz','1',1,rows,0,0,'')])
        result=calculate_source_panels(self.store.con,start,start+600,[],self.store.fields)
        self.assertEqual(len(result['minute']),9)
        self.assertEqual(len(result['five_minute']),1)
        # Column 3 is master views, column 6 is all requests (source panel 70).
        self.assertEqual(result['five_minute'][0],[start+300,5,5,5,5,5,10,0.5])
        self.assertEqual(result['minute'][0][1:7],[1,1,1,1,1,2])

    def test_popular_content_success_manifests_and_filters(self):
        self.store.con.execute("UPDATE requests SET content_title='Title A'")
        rows=[]
        for path,status,channel in [('/playlist.m3u8','206','x'),('/playlist.m3u8','200','x'),
                                    ('/playlist.m3u8','500','x'),('/playlist.m3u8','200',''),
                                    ('/segment_99.ts','200','x')]:
            row=fixtures.record(self.now,'D','s4','9','ua',path,status,channel)
            row['content_title']='Title B';row['_file']='content.gz';rows.append(row)
        self.store.publish([('content.gz','1',1,rows,0,0,'')])
        result=self.store.source_panels([])
        self.assertEqual(result['content'],[{'title':'Title B','ips':1,'devices':1,'sessions':1,'views':2}])
        filtered=self.store.source_panels([{'field':'statusCode','op':'=','value':'206'}])
        self.assertEqual(filtered['content'][0]['views'],1)
        self.assertFalse(result['content_truncated'])

    def test_empty_scope_has_no_fake_points_or_average(self):
        result=self.store.source_panels([{'field':'cliIP','op':'=','value':'absent'}])
        self.assertEqual(result['minute'],[])
        self.assertEqual(result['five_minute'],[])
        self.assertEqual(result['content'],[])
        self.assertEqual(result['summary']['segments'],0)
        self.assertEqual(result['summary']['bandwidth_bytes'],0)
        self.assertIsNone(result['summary']['avg_minutes'])

    def test_distribution_ids_and_ips_have_separate_exact_counts(self):
        result=self.store.clients([])
        self.assertEqual(result['totals']['unique_devices'],3)
        self.assertEqual(result['totals']['unique_cliip'],4)
        self.assertEqual(sum(r['unique_devices'] for r in result['platforms']),3)
        self.assertEqual(sum(r['unique_cliip'] for r in result['platforms']),4)


if __name__=='__main__':unittest.main(verbosity=2)
