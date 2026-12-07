import json
from pathlib import Path
import sys
import unittest
ROOT=Path(__file__).resolve().parents[1];sys.path.insert(0,str(ROOT));sys.path.insert(0,str(Path(__file__).parent))
import test_pipeline as fixtures
from networks import ASNLookup,calculate_networks,normalize_asn


class NetworkChecks(unittest.TestCase):
    def setUp(self):
        fixtures.PipelineChecks.setUp(self)
        self.reference_path=Path(self.temp.name)/'asn.json'
        self.reference_path.write_text(json.dumps({'metadata':{'adapter_version':1},'networks':{
            '55836':{'provider':'Jio','network_type':'Mobile ISP','country':'India'},
            '45609':{'provider':'Airtel','network_type':'Fixed Line ISP','country':'India'},
            '123':{'provider':'Jio','network_type':'Fixed Line ISP','country':'India'}}}),encoding='utf-8')
        self.reference=ASNLookup(self.reference_path)
        self.store.con.execute("UPDATE requests SET asn=CASE cliIP WHEN '1' THEN 'AS55836' WHEN '2' THEN '45609' WHEN '3' THEN '65000' ELSE '' END")

    tearDown=fixtures.PipelineChecks.tearDown

    def result(self,group='provider',filters=None):
        return calculate_networks(self.store.con,self.now-5,self.now+2,filters or [],self.store.fields,group,self.reference)

    def test_all_statuses_provider_coverage_and_nonadditive_ips(self):
        extra=fixtures.record(self.now,'','','1','ua','/main.m3u8','500');extra.update(_file='extra.gz',asn='AS45609')
        self.store.publish([('extra.gz','v1',1,[extra],0,0,'')]);result=self.result()
        self.assertEqual(result['totals'],{'unique_cliip':4,'requests':8,'distinct_asns':3,'decoded_providers':2,'provider_matched_requests':6,'missing_asn_requests':1})
        self.assertEqual(sum(row['unique_cliip'] for row in result['groups']),5)
        self.assertEqual(next(row for row in result['groups'] if row['name']=='Airtel')['unique_cliip'],2)
        self.assertTrue(any(row['name']=='Provider not decoded' for row in result['groups']))
        self.assertEqual(self.result(filters=[{'field':'statusCode','op':'=','value':'500'}])['totals']['unique_cliip'],2)
        self.assertEqual(self.result(filters=[{'field':'device_id','op':'is empty'}])['totals']['unique_cliip'],2)

    def test_canonical_asns_merge_and_provider_can_cover_multiple_asns(self):
        self.store.con.execute("UPDATE requests SET asn='055836'")
        self.store.con.execute("UPDATE requests SET asn='AS123' WHERE reqPath='/x/chunk_2.ts'")
        providers=self.result();self.assertEqual(len(providers['groups']),1)
        self.assertEqual(providers['groups'][0]['asns'],['123','55836'])
        self.assertEqual(providers['totals']['unique_cliip'],4)
        asns=self.result('asn');self.assertEqual(len(asns['groups']),2)
        self.assertEqual(sum(row['unique_cliip'] for row in asns['groups']),5)
        self.assertEqual(asns['totals']['unique_cliip'],4)

    def test_empty_missing_ip_and_invalid_asns(self):
        cases={'AS055836':'55836','as 45609':'45609','%35%35%38%33%36':'55836','0':'','AS0':'','123.0':'','1e3':'','4294967296':'','-':'',None:''}
        for value,expected in cases.items():self.assertEqual(normalize_asn(value),expected)
        self.store.con.execute("UPDATE requests SET asn='0',cliIP='' WHERE cliIP='4'")
        self.assertEqual(self.result()['totals']['unique_cliip'],3)
        empty=self.result(filters=[{'field':'cliIP','op':'=','value':'absent'}])
        self.assertEqual(empty['groups'],[]);self.assertEqual(empty['totals']['requests'],0)
        with self.assertRaises(ValueError):self.store.networks([],group='asn;drop table requests')
        with self.assertRaises(ValueError):self.store.networks([],window=-1)

    def test_offline_missing_reference_fallback_and_store_endpoint(self):
        self.reference_path.unlink()
        self.assertEqual(self.reference.resolve('55836')[1],'Jio')
        missing=ASNLookup(self.reference_path)
        result=calculate_networks(self.store.con,self.now-5,self.now+2,[],self.store.fields,'asn',missing)
        self.assertTrue(result['reference']['warning']);self.assertEqual(result['totals']['unique_cliip'],4)
        self.assertTrue(any(row['name']=='AS55836 · Provider not decoded' for row in result['groups']))
        self.assertEqual(self.store.networks([])['totals']['unique_cliip'],self.store.metrics([])['ips'])

    def test_sync_validates_and_preserves_previous_reference_on_failure(self):
        import importlib.util
        spec=importlib.util.spec_from_file_location('sync_asn_lookup',ROOT/'tools'/'sync_asn_lookup.py')
        module=importlib.util.module_from_spec(spec);spec.loader.exec_module(module)
        source=Path(self.temp.name)/'source.json';dest=Path(self.temp.name)/'dest.json'
        source.write_text(json.dumps({'55836':{'as_number':'55836','as_name':'Reliance Jio','status':'ok'},'0':{'status':'unknown'}}))
        module.sync(source,dest);self.assertEqual(ASNLookup(dest).resolve('AS55836')[1],'Reliance Jio')
        previous=dest.read_bytes();source.write_text(json.dumps({'55836':{'as_number':'45609','status':'ok'}}))
        with self.assertRaises(ValueError):module.sync(source,dest)
        self.assertEqual(dest.read_bytes(),previous)


if __name__=='__main__':unittest.main(verbosity=2)
