import concurrent.futures
import json
from pathlib import Path
import sys
import tempfile
import threading
import time
import unittest
ROOT=Path(__file__).resolve().parents[1];sys.path.insert(0,str(ROOT));sys.path.insert(0,str(Path(__file__).parent))
from access import AccessStore,AccessError
from webserver import AnalyticsCache,create_app
import test_pipeline as fixtures

PASSWORD='Audit-only password 2026!'


class AccessChecks(unittest.TestCase):
    def setUp(self):
        self.temp=tempfile.TemporaryDirectory();self.now=1000000.0
        self.access=AccessStore(Path(self.temp.name)/'auth.sqlite',clock=lambda:self.now)
        self.admin=self.access.create('owner@example.test','Owner',PASSWORD,'admin',must_change=False)
        self.viewer=self.access.create('viewer@example.test','Viewer',PASSWORD,'viewer',must_change=False)

    def tearDown(self):self.access.close();self.temp.cleanup()

    def test_password_hashing_random_sessions_and_no_password_disclosure(self):
        encoded=self.access.con.execute('SELECT password_hash FROM users WHERE id=?',[self.admin]).fetchone()[0]
        self.assertTrue(encoded.startswith('$argon2id$'));self.assertNotIn(PASSWORD,encoded)
        first,identity=self.access.login('OWNER@EXAMPLE.TEST',PASSWORD,'127.0.0.1');second,_=self.access.login('owner@example.test',PASSWORD,'127.0.0.1')
        self.assertNotEqual(first,second);self.assertNotIn(first,str(self.access.con.execute('SELECT * FROM sessions').fetchall()))
        self.assertEqual(identity['user']['role'],'admin');self.assertNotIn('password_hash',json.dumps(self.access.users()))
        self.assertNotIn(PASSWORD,json.dumps(self.access.history()))

    def test_idle_absolute_expiry_and_logout(self):
        token,_=self.access.login('viewer@example.test',PASSWORD,'127.0.0.1');self.assertIsNotNone(self.access.session(token))
        self.now+=1801;self.assertIsNone(self.access.session(token))
        token,_=self.access.login('viewer@example.test',PASSWORD,'127.0.0.1')
        for _ in range(49):self.now+=900;self.access.session(token)
        self.assertIsNone(self.access.session(token))
        token,_=self.access.login('viewer@example.test',PASSWORD,'127.0.0.1');self.access.logout(token,'viewer@example.test','127.0.0.1');self.assertIsNone(self.access.session(token))

    def test_role_disable_and_password_reset_revoke_sessions(self):
        token,_=self.access.login('viewer@example.test',PASSWORD,'127.0.0.1')
        self.access.update(self.viewer,{'active':False},'owner@example.test');self.assertIsNone(self.access.session(token))
        with self.assertRaises(AccessError):self.access.login('viewer@example.test',PASSWORD,'127.0.0.1')
        self.access.update(self.viewer,{'active':True,'role':'admin'},'owner@example.test')
        token,_=self.access.login('viewer@example.test',PASSWORD,'127.0.0.1');self.access.reset_password(self.viewer,'Another audit password!','owner@example.test');self.assertIsNone(self.access.session(token))
        token,identity=self.access.login('viewer@example.test','Another audit password!','127.0.0.1');self.assertTrue(identity['user']['must_change'])
        self.access.change_password(self.viewer,'Another audit password!','My own audit password!');self.assertIsNone(self.access.session(token))

    def test_last_admin_and_invalid_account_changes(self):
        for changes in ({'active':False},{'role':'viewer'}):
            with self.assertRaises(AccessError):self.access.update(self.admin,changes,'owner@example.test')
        for changes in ({'active':'false'},{'role':'superadmin'},{'name':''}):
            with self.assertRaises(AccessError):self.access.update(self.viewer,changes,'owner@example.test')
        with self.assertRaises(AccessError):self.access.create('../bad','Bad',PASSWORD)
        with self.assertRaises(AccessError):self.access.create('short@example.test','Short','short')
        with self.assertRaises(AccessError):self.access.create('owner@example.test','Duplicate',PASSWORD)

    def test_throttle_and_generic_failure(self):
        messages=[]
        for i in range(10):
            with self.assertRaises(AccessError) as error:self.access.login('missing@example.test','incorrect','10.0.0.1')
            messages.append(str(error.exception))
        self.assertEqual(len(set(messages)),1)
        with self.assertRaises(AccessError) as error:self.access.login('missing@example.test','incorrect','10.0.0.1')
        self.assertEqual(error.exception.status,429)
        self.now+=901
        with self.assertRaises(AccessError) as error:self.access.login('missing@example.test','incorrect','10.0.0.1')
        self.assertEqual(error.exception.status,401)

    def test_sessions_persist_across_restart(self):
        token,_=self.access.login('owner@example.test',PASSWORD,'127.0.0.1')
        self.access.close();self.access=AccessStore(Path(self.temp.name)/'auth.sqlite',clock=lambda:self.now)
        self.assertEqual(self.access.session(token)['user']['email'],'owner@example.test')

    def test_password_change_throttle_and_admin_reset_unlock(self):
        for _ in range(10):
            with self.assertRaises(AccessError):self.access.change_password(self.viewer,'incorrect','New audit password!')
        with self.assertRaises(AccessError) as error:self.access.change_password(self.viewer,PASSWORD,'New audit password!')
        self.assertEqual(error.exception.status,429)
        self.access.reset_password(self.viewer,'Reset audit password!','owner@example.test')
        self.access.change_password(self.viewer,'Reset audit password!','New audit password!')

    def test_competing_admin_changes_keep_one_active_admin(self):
        self.access.update(self.viewer,{'role':'admin'},'owner@example.test')
        def disable(user_id):
            try:self.access.update(user_id,{'active':False},'owner@example.test');return True
            except AccessError:return False
        with concurrent.futures.ThreadPoolExecutor(max_workers=2) as executor:results=list(executor.map(disable,[self.admin,self.viewer]))
        self.assertEqual(sum(results),1)
        self.assertEqual(sum(u['role']=='admin' and u['active'] for u in self.access.users()),1)

    def test_email_normalization_validation_and_unique_accounts(self):
        address=' Team.Reports+live@Example.TEST '
        self.access.create(address,'Team reports',PASSWORD)
        token,identity=self.access.login(address.upper(),PASSWORD,'127.0.0.1')
        self.assertEqual(identity['user']['email'],'team.reports+live@example.test')
        self.assertNotIn('username',identity['user']);self.assertIsNotNone(self.access.session(token))
        with self.assertRaises(AccessError):self.access.create(address.lower(),'Duplicate',PASSWORD)
        for invalid in ['plainuser','two@@example.test','.bad@example.test','bad..dots@example.test','bad@-example.test','bad@example..test','x'*65+'@example.test','bad name@example.test']:
            with self.subTest(email=invalid),self.assertRaises(AccessError):self.access.create(invalid,'Bad',PASSWORD)
        long_email='a'*64+'@'+'b'*63+'.'+'c'*63+'.'+'d'*58+'.co'
        self.assertEqual(len(long_email),254)
        self.access.create(long_email,'Long valid email',PASSWORD)
        self.assertEqual(self.access.login(long_email,PASSWORD,'127.0.0.1')[1]['user']['email'],long_email)

    def test_email_change_preserves_account_and_password_revokes_sessions(self):
        token,_=self.access.login('viewer@example.test',PASSWORD,'127.0.0.1')
        before=dict(self.access.con.execute('SELECT * FROM users WHERE id=?',[self.viewer]).fetchone())
        self.access.update(self.viewer,{'email':' Renamed@Example.TEST '},'owner@example.test')
        after=dict(self.access.con.execute('SELECT * FROM users WHERE id=?',[self.viewer]).fetchone())
        self.assertEqual({k:v for k,v in before.items() if k!='username'},{k:v for k,v in after.items() if k!='username'})
        self.assertIsNone(self.access.session(token))
        with self.assertRaises(AccessError):self.access.login('viewer@example.test',PASSWORD,'127.0.0.1')
        self.assertEqual(self.access.login('RENAMED@EXAMPLE.TEST',PASSWORD,'127.0.0.1')[1]['user']['id'],self.viewer)
        for address in ['bad','owner@example.test']:
            with self.assertRaises(AccessError):self.access.update(self.viewer,{'email':address,'active':False},'owner@example.test')
        self.assertEqual(self.access.users()[1]['active'],1)

    def test_migrate_legacy_administrator_without_resetting_password(self):
        self.access.con.execute('UPDATE users SET username=? WHERE id=?',['admin',self.admin])
        with self.assertRaises(AccessError):self.access.login('admin',PASSWORD,'127.0.0.1')
        self.access.update(self.admin,{'email':'smarth.sarin@vetostreaming.com'},'local migration')
        identity=self.access.login('smarth.sarin@vetostreaming.com',PASSWORD,'127.0.0.1')[1]
        self.assertEqual(identity['user']['id'],self.admin);self.assertEqual(identity['user']['role'],'admin')

    def test_eight_character_password_create_reset_and_change(self):
        user_id=self.access.create('eight@example.test','Eight characters','Abcd1234')
        self.assertEqual(self.access.login('eight@example.test','Abcd1234','127.0.0.1')[1]['user']['id'],user_id)
        self.access.reset_password(user_id,'Reset123','owner@example.test')
        self.assertTrue(self.access.login('eight@example.test','Reset123','127.0.0.1')[1]['user']['must_change'])
        self.access.change_password(user_id,'Reset123','Final123')
        self.assertFalse(self.access.login('eight@example.test','Final123','127.0.0.1')[1]['user']['must_change'])
        for invalid in ['1234567','x'*129]:
            with self.assertRaises(AccessError):self.access.create('invalid@example.test','Invalid',invalid)
            with self.assertRaises(AccessError):self.access.reset_password(user_id,invalid,'owner@example.test')
            with self.assertRaises(AccessError):self.access.change_password(user_id,'Final123',invalid)
        self.access.reset_password(user_id,'x'*128,'owner@example.test')
        self.assertEqual(self.access.login('eight@example.test','x'*128,'127.0.0.1')[1]['user']['id'],user_id)


class WebChecks(unittest.TestCase):
    def setUp(self):
        fixtures.PipelineChecks.setUp(self)
        self.access=AccessStore(Path(self.temp.name)/'auth.sqlite')
        self.admin=self.access.create('owner@example.test','Owner',PASSWORD,'admin',must_change=False)
        self.viewer=self.access.create('viewer@example.test','Viewer',PASSWORD,'viewer',must_change=False)
        class Pipeline:
            def status(self):return {'last_scan_ok':True,'last_scan':time.time(),'ingest_error':''}
        self.app=create_app(ROOT,self.store,Pipeline(),self.access,{'refresh_seconds':30,'allowed_hosts':['192.168.50.134'],
              'allowed_networks':['192.168.50.0/24']},offline=True)
        self.client=self.app.test_client();self.csrf=None

    def tearDown(self):self.access.close();fixtures.PipelineChecks.tearDown(self)

    def login(self,user='owner@example.test',password=PASSWORD):
        result=self.client.post('/api/auth/login',json={'email':user,'password':password},headers={'Origin':'http://localhost'})
        self.assertEqual(result.status_code,200);self.csrf=result.json['csrf'];return result

    def post(self,path,data):return self.client.post(path,json=data,headers={'Origin':'http://localhost','X-CSRF-Token':self.csrf})

    def test_anonymous_and_viewer_authorization(self):
        self.assertEqual(self.client.get('/').status_code,303)
        logo=self.client.get('/veto-logo.png')
        self.assertEqual(logo.status_code,200);self.assertEqual(logo.mimetype,'image/png')
        self.assertTrue(logo.data.startswith(b'\x89PNG\r\n\x1a\n'))
        for path in ('/api/status','/api/metrics','/api/clients','/api/networks','/api/options?field=UA','/api/admin/users','/comparison'):
            self.assertIn(self.client.get(path).status_code,(401,303))
        self.login('viewer@example.test');self.assertEqual(self.client.get('/').status_code,200)
        self.assertEqual(self.client.get('/api/metrics').status_code,200)
        self.assertEqual(self.client.get('/api/admin/users').status_code,403)
        self.assertEqual(self.post('/api/admin/users',{'email':'intruder@example.test','name':'No','password':PASSWORD}).status_code,403)

    def test_csrf_origin_host_and_lan_https(self):
        self.login()
        self.assertEqual(self.client.post('/api/auth/logout',json={},headers={'Origin':'http://localhost'}).status_code,403)
        self.assertEqual(self.client.post('/api/auth/logout',json={},headers={'Origin':'http://evil.test','X-CSRF-Token':self.csrf}).status_code,403)
        self.assertEqual(self.client.get('/health',headers={'Host':'evil.test'}).status_code,403)
        self.assertEqual(self.client.get('/health',base_url='http://192.168.50.134:8789',environ_base={'REMOTE_ADDR':'192.168.50.22'}).status_code,403)
        response=self.client.post('/api/auth/login',base_url='https://192.168.50.134:8789',environ_base={'REMOTE_ADDR':'192.168.50.22'},headers={'Origin':'https://192.168.50.134:8789'},json={'email':'viewer@example.test','password':PASSWORD})
        self.assertEqual(response.status_code,200)
        cookie=response.headers['Set-Cookie'];self.assertIn('Secure',cookie);self.assertIn('HttpOnly',cookie);self.assertIn('SameSite=Strict',cookie)
        self.assertEqual(self.client.get('/health',base_url='https://192.168.50.134:8789',environ_base={'REMOTE_ADDR':'8.8.8.8'}).status_code,403)

    def test_admin_lifecycle_and_forced_password_change(self):
        self.login()
        result=self.post('/api/admin/users',{'email':'newuser@example.test','name':'New User','password':PASSWORD,'role':'viewer'})
        self.assertEqual(result.status_code,201);user_id=result.json['id']
        self.assertEqual(self.post('/api/admin/users/'+str(user_id),{'active':False}).status_code,200)
        self.assertEqual(self.post('/api/admin/users/'+str(user_id),{'active':True}).status_code,200)
        self.assertEqual(self.post('/api/admin/users/'+str(user_id)+'/password',{'password':'Temporary password 2026!'}).status_code,200)
        self.post('/api/auth/logout',{})
        self.login('newuser@example.test','Temporary password 2026!')
        self.assertEqual(self.client.get('/api/metrics').status_code,428)
        self.assertEqual(self.client.get('/').location,'/account')
        self.assertEqual(self.post('/api/auth/password',{'current_password':'Temporary password 2026!','new_password':'Personal password 2026!'}).status_code,200)
        self.assertEqual(self.client.get('/api/auth/me').status_code,401)
        self.login('newuser@example.test','Personal password 2026!');self.assertEqual(self.client.get('/api/metrics').status_code,200)

    def test_secrets_input_limits_headers_and_route_traversal(self):
        self.login()
        status=self.client.get('/api/status');self.assertNotIn('cookie',status.json['fields'])
        self.assertEqual(self.client.get('/api/options?field=cookie').status_code,400)
        self.assertEqual(self.client.get('/api/options?field=queryStr').status_code,400)
        self.assertEqual(self.client.get('/api/metrics?filters='+json.dumps([{'field':'cookie','value':'secret'}])).status_code,400)
        self.assertEqual(self.client.get('/data/access.sqlite').status_code,404)
        self.assertEqual(self.client.get('/../settings.json').status_code,404)
        response=self.client.post('/api/admin/users',data='a'*20000,content_type='application/json',headers={'Origin':'http://localhost','X-CSRF-Token':self.csrf})
        self.assertEqual(response.status_code,413)
        self.assertIn("frame-ancestors 'none'",status.headers['Content-Security-Policy'])
        self.assertEqual(status.headers['Cache-Control'],'no-store')

    def test_fixed_window_kpis_unchanged(self):
        self.login();result=self.client.get('/api/metrics?at='+str(time.time()))
        self.assertEqual(result.status_code,200)
        for key,value in {'devices':3,'sessions':3,'ips':4,'new_devices':2,'returning_devices':1,'ip_ua_sessions':5,'views':2,'hours':0.01,'avg_minutes':0.15}.items():self.assertEqual(result.json[key],value)

    def test_account_forms_never_submit_passwords_in_a_url(self):
        import re
        for name in ['login.html','account.html','admin.html']:
            html=(ROOT/'web'/name).read_text(encoding='utf-8')
            for form in re.findall(r'<form\b[^>]*>',html):self.assertIn('method="post"',form)


class CacheChecks(unittest.TestCase):
    def test_failed_refresh_never_serves_expired_value_to_waiters(self):
        cache=AnalyticsCache();cache.values['same']=(0,{'stale':True})
        gate=threading.Barrier(6);calls=[]
        def calculate():calls.append(1);time.sleep(.2);raise RuntimeError('Simulated calculation failure')
        def read(_):
            gate.wait()
            try:return cache.get('same',calculate)
            except (RuntimeError,AccessError):return 'failed'
        with concurrent.futures.ThreadPoolExecutor(max_workers=6) as executor:
            results=list(executor.map(read,range(6)))
        self.assertEqual(results,['failed']*6)
        self.assertEqual(len(calls),1)
        self.assertFalse(cache.pending)
        self.assertEqual(cache.get('same',lambda:{'fresh':True}),{'fresh':True})

    def test_simultaneous_readers_share_one_calculation(self):
        cache=AnalyticsCache();calls=[]
        def calculate():calls.append(1);time.sleep(.1);return {'count':4}
        with concurrent.futures.ThreadPoolExecutor(max_workers=8) as executor:
            results=list(executor.map(lambda _:cache.get('same',calculate),range(8)))
        self.assertEqual(len(calls),1);self.assertTrue(all(r=={'count':4} for r in results))


class BackupChecks(unittest.TestCase):
    def test_online_backup_validates_and_closes_windows_handles(self):
        import importlib.util
        spec=importlib.util.spec_from_file_location('backup_access',ROOT/'tools'/'backup_access.py')
        module=importlib.util.module_from_spec(spec);spec.loader.exec_module(module)
        with tempfile.TemporaryDirectory(dir=ROOT/'data') as folder:
            root=Path(folder);(root/'data').mkdir()
            access=AccessStore(root/'data'/'access.sqlite')
            try:
                access.create('backupowner@example.test','Backup Owner',PASSWORD,'admin')
                token,_=access.login('backupowner@example.test',PASSWORD,'127.0.0.1')
                import sqlite3
                from contextlib import closing
                (root/'data'/'vod').mkdir()
                with closing(sqlite3.connect(root/'data'/'vod'/'catalogue.sqlite')) as catalogue:
                    catalogue.execute('PRAGMA journal_mode=WAL')
                    catalogue.execute('CREATE TABLE history(title TEXT)')
                    catalogue.execute("INSERT INTO history VALUES ('Retained CMS title')");catalogue.commit()
                    # Keep the live connection open while the online backup runs.
                    result=module.backup(root)
                self.assertTrue(result['verified']);self.assertEqual(result['accounts'],1)
                self.assertFalse(list((root/'data').glob('tmp*')))
                import zipfile,sqlite3
                from contextlib import closing
                restored=root/'data'/'restore.sqlite'
                with zipfile.ZipFile(result['saved']) as archive:restored.write_bytes(archive.read('data/access.sqlite'))
                restored_catalogue=root/'data'/'restored_catalogue.sqlite'
                with zipfile.ZipFile(result['saved']) as archive:restored_catalogue.write_bytes(archive.read('data/vod/catalogue.sqlite'))
                with closing(sqlite3.connect(restored_catalogue)) as con:self.assertEqual(con.execute('SELECT title FROM history').fetchone()[0],'Retained CMS title')
                with closing(sqlite3.connect(restored)) as con:self.assertEqual(con.execute('SELECT count(*) FROM sessions').fetchone()[0],0)
                self.assertIsNotNone(access.session(token))
            finally:access.close()

if __name__=='__main__':unittest.main(verbosity=2)
