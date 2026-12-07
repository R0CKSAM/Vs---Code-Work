import sys
from pathlib import Path
import unittest
ROOT=Path(__file__).resolve().parents[1]
sys.path.insert(0,str(ROOT));sys.path.insert(0,str(Path(__file__).parent))
import test_pipeline as fixtures
record=fixtures.record
from metrics import bounds,calculate_channel_series


class GroupedChartsChecks(unittest.TestCase):
    setUp=fixtures.PipelineChecks.setUp
    tearDown=fixtures.PipelineChecks.tearDown

    def test_playtime_matches_eligible_ts_rules_and_raw_name_scope(self):
        start=bounds()[1];end=self.now+1
        all_data=calculate_channel_series(self.store.con,start,end,[],self.store.fields)
        self.assertEqual(all_data['scope_requests'],7)
        self.assertEqual(all_data['scope_users'],4)
        self.assertEqual(all_data['scope_playtime_minutes'],0.4)
        self.assertEqual(all_data['channels'][0]['name'],'Other')
        self.assertEqual(all_data['channels'][0]['total_users'],4)
        raw=calculate_channel_series(self.store.con,start,end,[],self.store.fields,group_field='channel_name')
        self.assertEqual(raw['excluded_missing_channel_requests'],1)
        self.assertEqual(raw['included_requests'],6)
        self.assertEqual(raw['channels'][0]['name'],'x')
        self.assertEqual(raw['channels'][0]['total_minutes'],0.3)

    def test_distinct_totals_resample_filters_and_channel_overlap(self):
        start=bounds()[1]+600
        self.store.con.execute("UPDATE requests SET _ts=?,mapped_channel=CASE WHEN cliIP IN ('1','2') THEN 'Alpha' ELSE 'Beta' END",[start+1])
        extra=record(start+61,'A','s1','1','ua1','/x/chunk-6.ts');extra.update(_file='extra.gz',mapped_channel='Alpha')
        self.store.publish([('extra.gz','a',1,[extra],0,0,'')])
        result=calculate_channel_series(self.store.con,start,start+120,[],self.store.fields)
        by_name={c['name']:c for c in result['channels']}
        self.assertEqual(by_name['Alpha']['total_users'],2)
        self.assertEqual(by_name['Alpha']['summed_interval_users'],3)
        self.assertEqual([p[1] for p in by_name['Alpha']['points']],[2,1])
        self.assertEqual(by_name['Alpha']['total_minutes'],0.5)
        five=calculate_channel_series(self.store.con,start,start+300,[],self.store.fields,300)
        self.assertEqual(five['channels'][0]['points'][0][1],2)
        self.assertEqual(five['channels'][0]['points'][0][2],0.5)
        filtered=self.store.channel_series([{'field':'mapped_channel','op':'=','value':'Alpha'}],at=start+120,start=start)
        self.assertEqual(len(filtered['channels']),1)
        self.assertEqual(filtered['scope_requests'],6)
        self.assertEqual(filtered['scope_users'],2)

    def test_empty_result_and_invalid_controls(self):
        result=self.store.channel_series([{'field':'reqHost','op':'=','value':'no-match'}])
        self.assertEqual(result['channels'],[]);self.assertEqual(result['scope_requests'],0)
        for args in [{'interval':0},{'window':-1},{'group':'UA); DROP TABLE requests;--'}]:
            with self.assertRaises(ValueError):self.store.channel_series([],**args)

if __name__=='__main__':unittest.main(verbosity=2)
