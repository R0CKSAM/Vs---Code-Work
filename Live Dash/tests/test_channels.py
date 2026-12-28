import ast
import json
from pathlib import Path
import re
import sys
import tempfile
import time
import unittest
from unittest.mock import patch
from urllib.parse import unquote

ROOT=Path(__file__).resolve().parents[1]
sys.path.insert(0,str(ROOT))
import duckdb
from channels import ChannelMapper,current_mapper,DERIVED_FIELDS
from metrics import normalize,KPI_KEYS,bounds
from app import Store

class ChannelChecks(unittest.TestCase):
    def test_distributor_aliases(self):
        mapper=current_mapper()
        for host,candidate,label in [
            ('vetointv.akamaized.net','dreamboat-ch01','DreamBot Channel 1'),
            ('vetointv.akamaized-staging.net:443','dreamboat-ch99','DreamBot Channel 99'),
            ('other.net','dreamboat-ch01','Other'),
            ('vetostreams.akamaized.net','haruko-mpgov','MP Government Live'),
            ('vetostreams.akamaized.net','haruko-ch4','Haruko Channel 4'),
            ('b4u-vetoplay.akamaized-staging.net','b4u_music','B4U Music'),
            ('tennis-vod.akamaized.net','693ac32e6ca0d700028320f5','Davis VOD (693ac)'),
            ('tennis-vod.akamaized.net','693ac','Other'),
        ]:
            self.assertEqual(mapper.tags(host.upper(),'/'+candidate+'/a.ts')['mapped_channel'],label)

    def test_approved_examples_and_staging_restrictions(self):
        mapper=current_mapper()
        for host,path,label,rule in [
            ('video.example','/live/vglive-sk-274906/main.m3u8','India TV','path'),
            ('video.example','/v1/yrfmusic/chunk-1.ts','YRF Music','path'),
            ('vetostreams.akamaized.net','/indiatv/chunk-1.ts','India TV','host_and_path'),
            ('vetostreams.akamaized-staging.net','/indiatv/chunk-1.ts','Other','unmapped'),
            ('b4u-veto-m.akamaized.net','/live/vglive-sk-274906/chunk-1.ts','B4U Movies','host'),
            ('video.example','/f98c8ae68a354ab59a4e28e3dd700d4f/chunk-1.ts','Davis Cup (f98c8)','path'),
            ('video.example','/f98c8/chunk-1.ts','Other','unmapped'),
            ('video.example','/live/out/yrfmusic/chunk-1.ts','Other','unmapped'),
        ]:
            tags=mapper.tags(host,path)
            self.assertEqual((tags['mapped_channel'],tags['channel_tag_source']),(label,rule),(host,path))

    def test_mapping_does_not_replace_raw_app_channel(self):
        row=normalize({'reqTimeSec':str(time.time()),'reqHost':'video.example',
            'reqPath':'/live/vglive-sk-274906/chunk-1.ts','queryStr':'channel_name=Original+App+Name'})
        self.assertEqual(row['mapped_channel'],'India TV')
        self.assertEqual(row['channel_name'],'Original App Name')
        empty=normalize({'reqTimeSec':str(time.time()),'reqHost':'video.example',
            'reqPath':'/live/vglive-sk-274906/chunk-1.ts'})
        self.assertEqual(empty['channel_name'],'')

    def test_python_sql_and_shared_profile_agree(self):
        mapper=current_mapper();con=duckdb.connect();mapper.install_sql(con)
        source=Path(mapper.payload['source_file'])
        namespace=None
        if source.exists():
            from tools.sync_channels import extract
            self.assertEqual(ChannelMapper(extract(source)).version,mapper.version)
            tree=ast.parse(source.read_bytes());namespace={'unquote':unquote,'re':re}
            for node in tree.body:
                if isinstance(node,ast.Assign):
                    for target in node.targets:
                        if isinstance(target,ast.Name) and target.id in {'HOST_MAP','PATH_MAP','HOST_CANDIDATE_MAP','ARTIFACT_IDS','SKIP_PATH_SEGMENTS'}:
                            namespace[target.id]=ast.literal_eval(node.value)
            selected=[node for node in tree.body if isinstance(node,ast.For) and
                      any(isinstance(x,ast.Name) and x.id=='HOST_CANDIDATE_MAP' for x in ast.walk(node))]
            selected+=[node for node in tree.body if isinstance(node,ast.FunctionDef) and
                      node.name in {'normalize_token','resolve_channel','channel_candidate_sql'}]
            exec(compile(ast.Module(body=selected,type_ignores=[]),str(source),'exec'),namespace)
            self.assertEqual(mapper.pairs,namespace['HOST_CANDIDATE_MAP'])
        paths=['/live/out/a-1.ts','/v1/yrfmusic/main.m3u8','/hls/national/a.ts','plain.ts',
               'national_1080.ts','/VGLIVE-SK-274906/a.ts','/%79rfmusic/a.ts','/%2579rfmusic/a.ts',None,'',
               '/live/vglive-sk-274906/a.ts','/live/not-vglive-sk-x/a.ts','//indiatv/a.ts','/v1//yrfmusic/a.ts']
        paths += ['/'+candidate+'/chunk-123.ts' for candidate in mapper.paths]
        hosts=['video.example','vetostreams.akamaized.net','vetostreams.akamaized-staging.net',' B4U-VETO-M.AKAMAIZED.NET/ ']
        for path in paths:
            actual=mapper.candidate(path)
            self.assertEqual(con.execute('SELECT _tag_candidate(?)',[path]).fetchone()[0],actual,path)
            if namespace:
                original=con.execute('SELECT '+namespace['channel_candidate_sql']('p')+' FROM (SELECT ?::VARCHAR AS p)',[path]).fetchone()[0]
                self.assertEqual(actual,original or '',path)
            for host in hosts:
                label,rule=mapper.resolve(host,actual)
                if namespace:self.assertEqual(label,namespace['resolve_channel'](host,actual),(host,path))
        con.close()

    def test_existing_rows_migrate_without_changing_kpis_or_file_ledger(self):
        with tempfile.TemporaryDirectory(dir=ROOT/'data') as temporary:
            path=Path(temporary)/'channels.duckdb';settings={'memory_limit':'256MB','threads':1}
            store=Store(path,settings);now=time.time()-10
            rows=[]
            for n in range(3):
                row=normalize({'reqTimeSec':str(now),'reqHost':'video.example','reqPath':f'/live/vglive-sk-274906/chunk-{n}.ts',
                               'queryStr':'device_id=A&session_id=B','cliIP':'1','UA':'ua','statusCode':'200'})
                row['_file']='migrate.gz';rows.append(row)
            store.discover([{'key':'migrate.gz','etag':'v1','size':10,'stamp':now,'partition_day':bounds()[0]}])
            store.publish([('migrate.gz','v1',1,rows,0,0,'')]);before=store.metrics([])
            store.con.execute("UPDATE requests SET mapped_channel=NULL,channel_candidate=NULL,channel_tag_source=NULL")
            store.con.execute('DELETE FROM enrichment_state');store.con.close()
            store=Store(path,settings);after=store.metrics([])
            self.assertEqual({k:before[k] for k in KPI_KEYS},{k:after[k] for k in KPI_KEYS})
            self.assertEqual(store.con.execute('SELECT mapped_channel,channel_tag_source,count(*) FROM requests GROUP BY 1,2').fetchall(),[('India TV','path',3)])
            self.assertFalse(store.pending(1));self.assertEqual(store.status()['processed_files'],1)
            self.assertEqual(store.metrics([{'field':'mapped_channel','op':'=','value':'India TV'}])['matched_requests'],3)
            store.con.close()

    def test_mapping_change_retags_existing_rows(self):
        with tempfile.TemporaryDirectory(dir=ROOT/'data') as temporary:
            path=Path(temporary)/'channels.duckdb';settings={'memory_limit':'256MB','threads':1}
            store=Store(path,settings)
            row=normalize({'reqTimeSec':str(time.time()-10),'reqHost':'video.example','reqPath':'/live/vglive-sk-274906/chunk-1.ts'})
            row['_file']='one.gz';store.publish([('one.gz','v1',1,[row],0,0,'')]);store.con.close()
            payload=json.loads(json.dumps(current_mapper().payload));payload['path_map']['vglive-sk-274906']='Updated approved label'
            mapper=ChannelMapper(payload)
            with patch('app.current_mapper',return_value=mapper):store=Store(path,settings)
            self.assertEqual(store.con.execute('SELECT mapped_channel FROM requests').fetchone()[0],'Updated approved label')
            self.assertEqual(store.con.execute('SELECT count(*) FROM requests').fetchone()[0],1)
            store.con.close()

if __name__=='__main__':unittest.main(verbosity=2)
