import sys
from pathlib import Path
import unittest
ROOT=Path(__file__).resolve().parents[1]
sys.path.insert(0,str(ROOT));sys.path.insert(0,str(Path(__file__).parent))
import test_pipeline as fixtures
from clients import Classifier,HybridClassifier,Condition
from ua_lookup import normalize_ua,hints,LocalUALookup
import hashlib
import json
import tempfile


class ClassificationChecks(unittest.TestCase):
    def test_ordered_rules_decoding_and_missing_ua(self):
        rules=Classifier(json.loads((ROOT/'client_ua_rules.json').read_text(encoding='utf-8')))
        cases={
            'Dalvik Android AFTMM ExoPlayer':('Amazon Fire TV','FireOS',False),
            'Mozilla%20iPhone':('iPhone/iPad','iOS',False),
            'CPU OS 15_2 like Mac OS X':('Others','iOS',False),
            'Android ExoPlayer':('ExoPlayer-Android','Android',False),
            'Mozilla WebOS':('Others','webOS',False),
            'Windows NT':('Others','Others',False),
            'android':('Others','Others',False),
            None:('Unknown UA','Unknown UA',True),
            '-':('Unknown UA','Unknown UA',True),
        }
        for ua,expected in cases.items():
            with self.subTest(ua=ua):self.assertEqual(rules.classify(ua),expected)
        with self.assertRaises((ValueError,SyntaxError)):Condition("__import__('os')")

    def test_etl_normalization_hash_and_hybrid_precedence(self):
        import pyarrow as pa
        import pyarrow.parquet as pq
        self.assertEqual(normalize_ua(' Android%2520%2520TV+player '),'Android TV player')
        raws=['Android TV player','Android AFTMM','Android media3','Unfamiliar UA']
        records=[{'ua_hash':hashlib.sha256(normalize_ua(ua).encode()).hexdigest(),'platform_hint':platform,'os_hint':os}
                 for ua,platform,os in zip(raws,['Vontar','Anker','',''],['Android TV','Android','Android',''])]
        rules=Classifier(json.loads((ROOT/'client_ua_rules.json').read_text(encoding='utf-8')))
        with tempfile.TemporaryDirectory() as folder:
            path=Path(folder)/'reference.parquet';pq.write_table(pa.Table.from_pylist(records),path)
            engine=HybridClassifier(rules,LocalUALookup(path))
            self.assertEqual(engine.resolve('Android%2520%2520TV+player'),('Vontar','Android TV',False,True,True))
            self.assertEqual(engine.classify('Android AFTMM'),('Amazon Fire TV','FireOS',False))
            self.assertEqual(engine.classify('Android media3'),('Others','Android',False))
            self.assertEqual(engine.resolve('Unfamiliar UA'),('Others','Others',False,True,False))
            self.assertEqual(engine.resolve('new ExoPlayer Android'),('ExoPlayer-Android','Android',False,False,False))
            self.assertEqual(engine.resolve(None),('Unknown UA','Unknown UA',True,False,False))
            self.assertEqual(engine.metadata()['lookup_entries'],4)
            # Loading is a one-time snapshot, unaffected by future disk/network availability.
            path.unlink();self.assertEqual(engine.classify('Android TV player'),('Vontar','Android TV',False))
            absent=HybridClassifier(rules,LocalUALookup(path))
            self.assertTrue(absent.metadata()['warning'])
            self.assertEqual(absent.classify('Android AFTMM'),('Amazon Fire TV','FireOS',False))

    def test_unreliable_device_type_and_low_confidence_are_not_promoted(self):
        self.assertEqual(hints({'decode_status':'decoded_api','confidence':'high','device_type':'desktop','os_name':'Android'}),('','Android'))
        self.assertEqual(hints({'decode_status':'decoded_api','confidence':'low','brand':'Guess','os_name':'Android'}),('',''))
        self.assertEqual(hints({'decode_status':'unknown','confidence':'high','brand':'Guess'}),('',''))
        self.assertEqual(hints({'decode_status':'decoded_api','confidence':'high','brand':'Unknown','model':'Linux device','os_name':'GNU/Linux'}),('Linux device','Linux'))


class ClientChecks(unittest.TestCase):
    setUp=fixtures.PipelineChecks.setUp
    tearDown=fixtures.PipelineChecks.tearDown

    def test_exact_ip_counts_all_statuses_no_device_requirement_and_overlap(self):
        self.store.con.execute("UPDATE requests SET UA=CASE WHEN cliIP='1' THEN 'Android AFT' WHEN cliIP='2' THEN 'iPhone' WHEN cliIP='3' THEN '' ELSE 'Windows NT' END")
        extra=fixtures.record(self.now,'','','1','iPhone','/image.jpg','500');extra['_file']='extra.gz'
        self.store.publish([('extra.gz','v1',1,[extra],0,0,'')])
        result=self.store.clients([])
        self.assertEqual(result['totals']['unique_cliip'],4)
        self.assertEqual(result['totals']['requests'],8)
        self.assertEqual(result['totals']['ips_seen_with_missing_ua'],1)
        self.assertEqual(sum(r['unique_cliip'] for r in result['platforms']),5)
        self.assertEqual({r['name']:r['unique_cliip'] for r in result['operating_systems']},{'iOS':2,'FireOS':1,'Others':1,'Unknown UA':1})
        blank=self.store.clients([{'field':'device_id','op':'is empty'}])
        self.assertEqual(blank['totals']['unique_cliip'],2)
        failed=self.store.clients([{'field':'statusCode','op':'=','value':'500'}])
        self.assertEqual(failed['totals']['unique_cliip'],2)

    def test_empty_filters_ranges_and_missing_ip(self):
        self.store.con.execute("UPDATE requests SET cliIP='' WHERE cliIP='4'")
        result=self.store.clients([])
        self.assertEqual(result['totals']['unique_cliip'],3)
        self.assertEqual(result['totals']['unique_cliip'],self.store.metrics([])['ips'])
        empty=self.store.clients([{'field':'cliIP','op':'=','value':'absent'}])
        self.assertEqual(empty['platforms'],[])
        self.assertEqual(empty['totals']['unique_cliip'],0)
        self.assertEqual(self.store.clients([],window=3600)['totals']['unique_cliip'],3)
        with self.assertRaises(ValueError):self.store.clients([],window=-1)

if __name__=='__main__':unittest.main(verbosity=2)
