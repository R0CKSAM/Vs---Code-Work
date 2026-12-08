import sys
from pathlib import Path
import unittest
ROOT=Path(__file__).resolve().parents[1]
sys.path.insert(0,str(ROOT));sys.path.insert(0,str(Path(__file__).parent))
import test_pipeline as fixtures
from metrics import bounds
from geo import calculate_geo


class GeoChecks(unittest.TestCase):
    setUp=fixtures.PipelineChecks.setUp
    tearDown=fixtures.PipelineChecks.tearDown

    def test_grafana_status_state_rules_decoding_and_unknowns(self):
        self.store.con.execute("UPDATE requests SET country='IN',state='',city='MUMBAI'")
        self.store.con.execute("UPDATE requests SET state='DL',city='NEW%20DELHI' WHERE cliIP='1'")
        result=self.store.geo([])
        self.assertEqual(result['totals']['unique_ips'],2)
        self.assertEqual(result['totals']['successful_requests'],4)
        self.assertEqual(result['totals']['playtime_minutes'],0.3)
        self.assertEqual(result['totals']['excluded_missing_state_minutes'],0.1)
        self.assertEqual(result['totals']['missing_geo_requests']['state'],1)
        self.assertTrue(any(r['name']=='State not reported · IN' for r in result['locations']))
        cities=self.store.geo([],level='city')
        self.assertTrue(any(r['city']=='NEW DELHI' for r in cities['locations']))
        filtered=self.store.geo([{'field':'state','op':'=','value':'DL'}])
        self.assertEqual(filtered['totals']['unique_ips'],1)
        self.assertEqual(filtered['totals']['playtime_minutes'],0.3)

    def test_region_uniques_are_not_added_to_overall_users(self):
        self.store.con.execute("UPDATE requests SET country='IN',state='DL',city='DELHI'")
        extra=fixtures.record(self.now,'A','s1','1','ua1','/x/chunk-7.ts')
        extra.update(_file='extra.gz',country='IN',state='MH',city='MUMBAI')
        self.store.publish([('extra.gz','v1',1,[extra],0,0,'')])
        state=self.store.geo([])
        self.assertEqual(state['totals']['unique_ips'],2)
        self.assertEqual(sum(r['unique_ips'] for r in state['locations']),3)
        country=self.store.geo([],level='country')
        self.assertEqual(len(country['locations']),1)
        self.assertEqual(country['locations'][0]['unique_ips'],2)

    def test_same_city_names_in_different_states_stay_separate(self):
        self.store.con.execute("UPDATE requests SET country='US',city='SPRINGFIELD',state=CASE WHEN cliIP='1' THEN 'IL' ELSE 'MA' END")
        result=self.store.geo([],level='city')
        self.assertEqual({r['name'] for r in result['locations']},{'SPRINGFIELD · IL · US','SPRINGFIELD · MA · US'})
        self.assertEqual(result['totals']['unique_ips'],2)

    def test_encoded_variants_share_one_location_without_double_counting_ips(self):
        self.store.con.execute("UPDATE requests SET country='IN',state='Delhi',city='NEW%20DELHI'")
        self.store.con.execute("UPDATE requests SET city='NEW DELHI' WHERE reqPath='/x/chunk_2.ts'")
        result=self.store.geo([],level='city')
        self.assertEqual(len(result['locations']),1)
        self.assertEqual(result['locations'][0]['city'],'NEW DELHI')
        self.assertEqual(result['locations'][0]['unique_ips'],2)

    def test_empty_missing_location_and_invalid_controls(self):
        self.store.con.execute("UPDATE requests SET country='',state='',city=''")
        result=self.store.geo([])
        self.assertEqual(result['locations'][0]['name'],'State not reported · Unknown country')
        self.assertEqual(result['totals']['playtime_minutes'],0)
        empty=self.store.geo([{'field':'statusCode','op':'=','value':'404'}])
        self.assertEqual(len(empty['locations']),1);self.assertEqual(empty['totals']['unique_ips'],0)
        self.assertEqual((empty['locations'][0]['successful_requests'],empty['locations'][0]['requests']),(0,2))
        for kwargs in ({'level':'city;drop table requests'},{'window':-1}):
            with self.assertRaises(ValueError):self.store.geo([],**kwargs)

    def test_all_http_requests_include_error_only_locations_and_reconcile(self):
        self.store.con.execute("UPDATE requests SET country='IN',state='Delhi',city='New Delhi'")
        self.store.con.execute("UPDATE requests SET state='Error only' WHERE statusCode='500'")
        result=self.store.geo([])
        self.assertEqual(sum(r['requests'] for r in result['locations']),7)
        self.assertEqual(sum(r['successful_requests'] for r in result['locations']),4)
        self.assertEqual(result['totals']['scope_requests'],7)
        error=next(r for r in result['locations'] if r['state']=='Error only')
        self.assertEqual((error['requests'],error['successful_requests'],error['unique_ips'],error['playtime_minutes']),(1,0,0,0))
        empty=self.store.geo([{'field':'statusCode','op':'=','value':'999'}])
        self.assertEqual(empty['locations'],[])
        self.assertEqual(empty['totals']['scope_requests'],0)

if __name__=='__main__':unittest.main(verbosity=2)
