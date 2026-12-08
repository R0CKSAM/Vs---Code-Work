import csv
import io
import json
from pathlib import Path
import sys
import tempfile
import time
import unittest
from unittest.mock import patch

ROOT=Path(__file__).resolve().parents[1]
sys.path.insert(0,str(ROOT))
from catalogue import Catalogue,parse_export,DEFAULT_HOST
from metrics import normalize,bounds
from app import Store
from access import AccessStore
from webserver import create_app


def export(rows,headers=('video_key','title','category')):
    data=io.StringIO();writer=csv.writer(data);writer.writerow(headers);writer.writerows(rows)
    return data.getvalue().encode('utf-8-sig')


class CatalogueChecks(unittest.TestCase):
    def setUp(self):
        self.temp=tempfile.TemporaryDirectory()
        self.catalogue=Catalogue(Path(self.temp.name)/'catalogue.sqlite')

    def tearDown(self):self.temp.cleanup()

    def test_rename_idempotence_and_persistent_history(self):
        data=export([['abc123','Original title','Sports']])
        self.assertEqual(self.catalogue.ingest(data,'all.csv','admin')['changed'],1)
        self.assertEqual(self.catalogue.ingest(data,'all.csv','admin')['changed'],0)
        self.catalogue.ingest(export([['abc123','Renamed title','Sports']]),'next.csv','admin')
        reopened=Catalogue(self.catalogue.path)
        self.assertEqual(reopened.snapshot()[0]['title'],'Renamed title')
        self.assertEqual(len(reopened.history(DEFAULT_HOST,'abc123')),2)
        self.assertEqual(reopened.status()['videos'],1)

    def test_partial_export_preserves_category_dates_and_absent_records(self):
        self.catalogue.ingest(export([['abc123','First','Sports'],['xyz123','Second','News']]),'all.csv','admin')
        self.catalogue.ingest(export([['abc123','Renamed']],('vod_key','video_title')),'partial.csv','admin')
        rows={r['video_key']:r for r in self.catalogue.snapshot()}
        self.assertEqual(rows['abc123']['category'],'Sports');self.assertEqual(len(rows),2)

    def test_invalid_and_conflicting_files_rollback_atomically(self):
        self.catalogue.ingest(export([['abc123','Good','Sports']]),'good.csv','admin')
        for payload,name in [(export([['abc123','Bad','Sports'],['abc123','Conflict','News']]),'bad.csv'),
                             (b'<html>sign in</html>','login.csv'),(export([['x.ts','Bad','News']]),'bad.csv'),
                             (export([]),'empty.csv'),(b'not zip','bad.xlsx')]:
            with self.assertRaises(ValueError):self.catalogue.ingest(payload,name,'admin')
        self.assertEqual(self.catalogue.snapshot()[0]['title'],'Good')
        self.assertEqual(self.catalogue.status()['last_import']['id'],1)

    def test_xlsx_headers_html_entities_and_host_scope(self):
        from openpyxl import Workbook
        workbook=Workbook();sheet=workbook.active
        sheet.append([' VOD KEY ',' VIDEO TITLE ',' category_name ','req_host'])
        sheet.append(['abc123','India &amp; Australia','Sports','other-vod.example'])
        buf=io.BytesIO();workbook.save(buf);workbook.close()
        self.catalogue.ingest(buf.getvalue(),'catalogue.xlsx','admin')
        row=self.catalogue.snapshot()[0]
        self.assertEqual((row['host'],row['title']),('other-vod.example','India & Australia'))

    def test_real_cms_xls_suffix_with_csv_content(self):
        payload=export([['Sports','Current title','abc123','08-12-2026 11:21:39']],('category_name       ','video_title         ','vod_key             ','publish_date        '))
        self.catalogue.ingest(payload,'veto-video-report.xls','admin')
        self.assertEqual(self.catalogue.snapshot()[0]['title'],'Current title')
        with self.assertRaises(ValueError):parse_export(b'\xd0\xcf\x11\xe0binary legacy XLS','legacy.xls')


class PerformanceChecks(unittest.TestCase):
    def setUp(self):
        self.temp=tempfile.TemporaryDirectory(dir=ROOT/'data')
        self.folder=Path(self.temp.name)
        self.store=Store(self.folder/'today.duckdb',{'memory_limit':'256MB','threads':1})
        self.catalogue=Catalogue(self.folder/'catalogue.sqlite')
        self.now=time.time()-10
        self.catalogue.ingest(export([['abc123','New CMS title','Sports'],['xyz123','Second video','Sports']]),'cms.csv','admin')
        paths=[('abc123','master.m3u8','200','1','Old title'),('abc123','abc_0.ts','200','1','Old title'),
               ('abc123','abc_1.ts','206','1','New log title'),('abc123','abc_2.ts','404','2',''),
               ('xyz123','master.m3u8','200','1','Second video'),('xyz123','xyz_0.ts','200','1','Second video'),
               ('nomap1','master.m3u8','200','3','Log only title')]
        rows=[]
        for key,filename,status,ip,title in paths:
            row=normalize(dict(reqTimeSec=self.now,reqHost=DEFAULT_HOST,
                reqPath=f'693ac32e6ca0d700028320f5/2026/12/{key}/files/{filename}',
                cliIP=ip,statusCode=status,content_type='vod',content_title=title,category_name='Log category'))
            row['_file']='vod.gz';rows.append(row)
        bad=normalize(dict(reqTimeSec=self.now,reqHost=DEFAULT_HOST,reqPath='/live/stream/random/segment.ts',cliIP='4',statusCode='200'))
        bad['_file']='vod.gz';rows.append(bad)
        self.store.discover([dict(key='vod.gz',etag='1',size=100,stamp=self.now,partition_day=bounds()[0])])
        self.store.publish([('vod.gz','1',1,rows,0,0,'')])

    def tearDown(self):self.store.con.close();self.temp.cleanup()

    def query(self,**kwargs):return self.store.vod([],self.catalogue.snapshot(),**kwargs)

    def test_category_exact_distincts_rename_and_estimates(self):
        result=self.query()
        rows={r['video_key']:r for r in result['content']}
        self.assertEqual(rows['abc123']['title'],'New CMS title')
        self.assertEqual(rows['abc123']['title_variants'],2)
        self.assertEqual(rows['abc123']['cliip'],2)
        self.assertEqual(rows['abc123']['views'],1)
        self.assertAlmostEqual(rows['abc123']['hours'],12/3600,places=4)
        cat=next(r for r in result['categories'] if r['category']=='Sports')
        self.assertEqual(cat['cliip'],2) # Per-video counts would incorrectly sum to 3.
        self.assertEqual(cat['videos'],2)
        self.assertEqual(result['total']['cliip'],4)
        self.assertEqual(result['total']['unresolved_requests'],1)
        self.assertEqual(rows['nomap1']['title_source'],'Log title')

    def test_filter_search_sort_host_and_empty_data(self):
        self.assertEqual(len(self.query(search='CMS')['content']),1)
        self.assertEqual(self.query(category='Sports')['total']['cliip'],2)
        self.assertEqual(len(self.query(category='No category')['content']),0)
        self.assertEqual(self.query(search="' OR 1=1 --")['total']['requests'],0)
        with self.assertRaises(ValueError):self.query(sort='drop table')
        original=self.query()['total']['requests']
        self.catalogue.ingest(export([['abc123','Wrong host title','Wrong','other-vod.example']],('video_key','title','category','host')),'other.csv','admin')
        result=self.query()
        self.assertEqual(result['total']['requests'],original)
        self.assertNotIn('Wrong host title',[r['title'] for r in result['content']])
        filtered=self.store.vod([dict(field='cliIP',op='=',value='1')],self.catalogue.snapshot())
        self.assertEqual(filtered['total']['cliip'],1)


class WebChecks(PerformanceChecks):
    def setUp(self):
        super().setUp()
        self.access=AccessStore(self.folder/'access.sqlite')
        self.access.create('admin@example.test','Admin','TestPassword1','admin',must_change=False)
        self.access.create('viewer@example.test','Viewer','TestPassword1','viewer',must_change=False)
        class Pipeline:
            def status(self):return {}
        self.web=create_app(ROOT,self.store,Pipeline(),self.access,{'refresh_seconds':30},offline=True,catalogue_path=self.catalogue.path)
        self.client=self.web.test_client()

    def tearDown(self):self.access.close();super().tearDown()

    def login(self,email):
        response=self.client.post('/api/auth/login',json={'email':email,'password':'TestPassword1'},headers={'Origin':'http://localhost'})
        self.assertEqual(response.status_code,200)
        return {'Origin':'http://localhost','X-CSRF-Token':response.json['csrf']}

    def test_catalogue_authorization_csrf_and_upload(self):
        self.assertEqual(self.client.get('/api/vod').status_code,401)
        headers=self.login('viewer@example.test')
        self.assertEqual(self.client.get('/api/vod').status_code,200)
        self.assertNotIn('actor',self.client.get('/api/catalogue').json['last_import'])
        self.assertEqual(self.client.post('/api/admin/catalogue/sync',json={},headers=headers).status_code,403)
        headers=self.login('admin@example.test')
        data=export([['abc123','New imported title','Sports']])
        self.assertEqual(self.client.post('/api/admin/catalogue/import',data={'file':(io.BytesIO(data),'test.csv')},headers={'Origin':'http://localhost'}).status_code,403)
        result=self.client.post('/api/admin/catalogue/import',data={'file':(io.BytesIO(data),'test.csv')},headers=headers)
        self.assertEqual(result.status_code,200);self.assertEqual(result.json['changed'],1)
        self.assertIn('New imported title',[r['title'] for r in self.client.get('/api/vod').json['content']])
        history=self.client.get('/api/catalogue/history?host='+DEFAULT_HOST+'&key=abc123').json
        self.assertEqual(len(history['history']),2)

    def test_sync_does_not_launch_without_authorized_click(self):
        headers=self.login('admin@example.test')
        self.assertFalse(self.client.get('/api/admin/catalogue/sync').json['running'])
        with patch.object(self.web.extensions['cms_sync'],'start',return_value={'running':True}) as start:
            self.assertEqual(self.client.post('/api/admin/catalogue/sync',json={},headers=headers).status_code,202)
            start.assert_called_once_with('admin@example.test')


if __name__=='__main__':unittest.main()
