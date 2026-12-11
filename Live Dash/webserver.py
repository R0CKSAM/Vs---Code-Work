"""Authenticated WSGI application, served by Waitress behind the LAN TLS proxy."""
from collections import OrderedDict
import hmac
import ipaddress
import json
import logging
import math
from pathlib import Path
import threading
import time
from flask import Flask,Response,g,jsonify,redirect,request
from werkzeug.exceptions import HTTPException
from access import AccessError
from metrics import bounds
from catalogue import Catalogue,MAX_FILE
from cms_sync import CMSSync

COOKIE='live_dash_session'
SENSITIVE_FIELDS={'cookie','queryStr','URL','referer'}


class AnalyticsCache:
    """Brief shared snapshots avoid repeating the same query for every LAN viewer."""
    def __init__(self):
        self.lock=threading.Lock();self.values=OrderedDict();self.pending={};self.slots=threading.BoundedSemaphore(2)

    def get(self,key,calculate):
        with self.lock:
            cached=self.values.get(key)
            if cached and cached[0]>time.monotonic():return cached[1]
            flight=self.pending.get(key);owner=flight is None
            if owner:flight=self.pending[key]={'event':threading.Event()}
        if not owner:
            if not flight['event'].wait(25):raise AccessError('The dashboard is busy. Please retry shortly.',503)
            if 'value' in flight:return flight['value']
            raise AccessError('The request could not finish. Please retry.',503)
        acquired=False
        try:
            acquired=self.slots.acquire(timeout=10)
            if not acquired:raise AccessError('The dashboard is busy. Please retry shortly.',503)
            value=calculate()
            with self.lock:
                self.values[key]=(time.monotonic()+10,value);self.values.move_to_end(key)
                flight['value']=value
                while len(self.values)>64:self.values.popitem(last=False)
            return value
        finally:
            if acquired:self.slots.release()
            with self.lock:self.pending.pop(key,None);flight['event'].set()


def create_app(root,store,pipeline,access,settings,offline=False,catalogue_path=None):
    root=Path(root);web=root/'web';app=Flask(__name__,static_folder=None)
    app.config.update(MAX_CONTENT_LENGTH=24*1024*1024,JSON_SORT_KEYS=False)
    catalogue=Catalogue(catalogue_path or root/'data'/'vod'/'catalogue.sqlite')
    cms=CMSSync(root/'data'/'vod'/'cms',catalogue)
    app.extensions['vod_catalogue']=catalogue
    app.extensions['cms_sync']=cms
    cache=AnalyticsCache()
    hosts={'127.0.0.1','localhost',*settings.get('allowed_hosts',[])}
    networks=[ipaddress.ip_network(v) for v in settings.get('allowed_networks',['127.0.0.0/8','::1/128'])]
    assets={'range.js','grafana-layout.js','panel-plots.js','source-panels.js','dashboard-theme.css','app.js','chart.js','channel-charts.js','geo-charts.js','client-charts.js','network-charts.js','vod.js','style.css','auth.js','login.js','admin.js','veto-logo.png'}

    def page(name):return Response((web/name).read_bytes(),content_type='text/html; charset=utf-8')
    def body():
        if not request.is_json:raise AccessError('Send JSON data.',415)
        value=request.get_json()
        if not isinstance(value,dict):raise AccessError('Send a JSON object.')
        return value

    @app.before_request
    def protect():
        if request.path!='/api/admin/catalogue/import' and (request.content_length or 0)>16384:
            raise AccessError('This request is too large.',413)
        host=request.host.split(':')[0].lower()
        if host not in hosts:raise AccessError('Unrecognized dashboard address.',403)
        try:ip=ipaddress.ip_address(request.remote_addr)
        except ValueError:raise AccessError('Network access denied.',403)
        if not ip.is_loopback and not any(ip in network for network in networks):raise AccessError('Network access denied.',403)
        if not ip.is_loopback and not request.is_secure:raise AccessError('Use the HTTPS dashboard address.',403)
        if request.headers.get('Sec-Fetch-Site')=='cross-site':raise AccessError('Cross-site requests are not allowed.',403)
        if request.method not in ('GET','HEAD','OPTIONS'):
            if request.headers.get('Origin')!=request.host_url.rstrip('/'):
                raise AccessError('This request did not come from the dashboard. Reload and retry.',403)
        g.identity=access.session(request.cookies.get(COOKIE))
        public=request.path in {'/login','/health','/api/auth/login'} or request.path.lstrip('/') in assets
        if public:return
        if not g.identity:
            if request.path.startswith('/api/'):raise AccessError('Please sign in to continue.',401)
            return redirect('/login',303)
        user=g.identity['user']
        if user['must_change'] and request.path not in {'/account','/api/auth/me','/api/auth/password','/api/auth/logout'}:
            if request.path.startswith('/api/'):raise AccessError('Change your temporary password before continuing.',428)
            return redirect('/account',303)
        if (request.path=='/admin' or request.path.startswith('/api/admin/')) and user['role']!='admin':
            raise AccessError('Administrator access is required.',403)
        if request.method not in ('GET','HEAD','OPTIONS'):
            if not hmac.compare_digest(request.headers.get('X-CSRF-Token',''),g.identity['csrf']):
                raise AccessError('Your form expired. Reload the page and retry.',403)

    @app.after_request
    def headers(response):
        response.headers.update({'Cache-Control':'no-store','X-Content-Type-Options':'nosniff','X-Frame-Options':'DENY',
            'Referrer-Policy':'no-referrer','Cross-Origin-Resource-Policy':'same-origin',
            'Permissions-Policy':'camera=(), microphone=(), geolocation=()',
            'Content-Security-Policy':"default-src 'self'; script-src 'self'; style-src 'self'; connect-src 'self'; img-src 'self' data:; frame-ancestors 'none'; base-uri 'none'; form-action 'self'; object-src 'none'"})
        if request.is_secure:response.headers['Strict-Transport-Security']='max-age=86400'
        if response.status_code in (429,503):response.headers['Retry-After']='15' if response.status_code==503 else '900'
        return response

    @app.errorhandler(Exception)
    def failure(error):
        if isinstance(error,AccessError):status=error.status;message=str(error)
        elif isinstance(error,HTTPException):status=error.code;message=error.description
        elif isinstance(error,(ValueError,TypeError)):status=400;message=str(error)
        else:
            logging.getLogger('live-dash').exception('Web request failed');status=500
            message='Could not complete this request. Please retry or contact your administrator.'
        if request.path.startswith('/api/') or request.path=='/health':return jsonify(error=message),status
        return Response('<!doctype html><html lang="en"><meta charset="utf-8"><title>STREAM · Request unavailable</title><link rel="stylesheet" href="/style.css"><body class="auth-body"><main class="auth-card"><h1>Request unavailable</h1><p>Please sign in with an authorized account or return to the dashboard.</p><a class="action-link" href="/">Return to dashboard</a></main></body></html>',status=status,content_type='text/html')

    @app.get('/health')
    def health():return jsonify(ok=True,service='Live Dash')

    @app.get('/login')
    def login_page():
        if g.identity:return redirect('/account' if g.identity['user']['must_change'] else '/',303)
        return page('login.html')

    @app.get('/')
    def dashboard():return page('index.html')

    @app.get('/account')
    def account_page():return page('account.html')

    @app.get('/admin')
    def admin_page():return page('admin.html')

    @app.get('/<asset>')
    def asset_page(asset):
        if asset not in assets:raise AccessError('Not found.',404)
        mime='image/png' if asset.endswith('.png') else 'text/css; charset=utf-8' if asset.endswith('.css') else 'text/javascript; charset=utf-8'
        return Response((web/asset).read_bytes(),content_type=mime)

    @app.post('/api/auth/login')
    def login():
        data=body();token,identity=access.login(data.get('email'),data.get('password'),request.remote_addr)
        response=jsonify(identity)
        response.set_cookie(COOKIE,token,max_age=43200,httponly=True,secure=request.is_secure,samesite='Strict',path='/')
        return response

    @app.get('/api/auth/me')
    def me():return jsonify(g.identity)

    @app.post('/api/auth/logout')
    def logout():
        access.logout(request.cookies[COOKIE],g.identity['user']['email'],request.remote_addr)
        response=jsonify(ok=True);response.delete_cookie(COOKIE,path='/',secure=request.is_secure,httponly=True,samesite='Strict');return response

    @app.post('/api/auth/password')
    def password():
        data=body();access.change_password(g.identity['user']['id'],data.get('current_password'),data.get('new_password'),request.remote_addr)
        response=jsonify(ok=True);response.delete_cookie(COOKIE,path='/');return response

    @app.get('/api/admin/users')
    def users():return jsonify(users=access.users())

    @app.post('/api/admin/users')
    def add_user():
        data=body();user_id=access.create(data.get('email'),data.get('name'),data.get('password'),data.get('role','viewer'),g.identity['user']['email'],request.remote_addr)
        return jsonify(ok=True,id=user_id),201

    @app.post('/api/admin/users/<int:user_id>')
    def edit_user(user_id):
        access.update(user_id,body(),g.identity['user']['email'],request.remote_addr);return jsonify(ok=True)

    @app.post('/api/admin/users/<int:user_id>/password')
    def reset_user(user_id):
        access.reset_password(user_id,body().get('password'),g.identity['user']['email'],request.remote_addr);return jsonify(ok=True)

    @app.get('/api/admin/audit')
    def audit():return jsonify(events=access.history())

    @app.get('/api/catalogue')
    def catalogue_status():
        value=catalogue.status()
        # Import actor/filename are admin audit details, not viewer-facing metadata.
        if value['last_import'] and g.identity['user']['role']!='admin':
            value['last_import']={k:v for k,v in value['last_import'].items() if k not in {'actor','filename','sha256'}}
        return jsonify(value)

    @app.get('/api/catalogue/history')
    def catalogue_history():
        host=request.args.get('host','');key=request.args.get('key','')
        if len(host)>255 or len(key)>128:raise AccessError('Invalid content identifier.')
        return jsonify(history=catalogue.history(host,key))

    @app.get('/api/admin/catalogue/sync')
    def sync_status():return jsonify(cms.status())

    @app.post('/api/admin/catalogue/sync')
    def sync_start():
        # Interactive login windows are opened only by an administrator at the host.
        if not ipaddress.ip_address(request.remote_addr).is_loopback:
            raise AccessError('Open http://127.0.0.1:8788 on the hosting PC to sign in to CMS. From another device, use Import catalogue.',403)
        access.audit(g.identity['user']['email'],'catalogue.refresh_started','VOD catalogue',request.remote_addr)
        return jsonify(cms.start(g.identity['user']['email'])),202

    @app.post('/api/admin/catalogue/cancel')
    def sync_cancel():return jsonify(cms.cancel())

    @app.post('/api/admin/catalogue/import')
    def import_catalogue():
        if cms.status()['running']:raise AccessError('Wait for the CMS refresh or cancel it before importing.',409)
        upload=request.files.get('file')
        if upload is None or not upload.filename:raise AccessError('Choose a CSV or XLSX catalogue.')
        payload=upload.stream.read(MAX_FILE+1)
        result=catalogue.ingest(payload,upload.filename,g.identity['user']['email'])
        access.audit(g.identity['user']['email'],'catalogue.imported',str(result['import_id']),request.remote_addr)
        return jsonify(ok=True,**result)

    @app.get('/api/status')
    def status():
        value={**pipeline.status(),**store.status(),'day':bounds()[0],'server_time':time.time(),
            'fields':[f for f in store.fields if f not in SENSITIVE_FIELDS],
            'refresh_seconds':settings['refresh_seconds'],'offline':offline,'channel_mapping':store.mapper.metadata()}
        value['backfill_complete']=(value['last_scan_ok'] is True and value['pending_files']==0 and value['rejected_rows']==0
            and value['last_scan']>=bounds()[1] and not value['ingest_error'])
        return jsonify(value)

    @app.get('/api/<kind>')
    def analytics(kind):
        args=request.args;filters=json.loads(args.get('filters','[]'))
        if not isinstance(filters,list):raise AccessError('Filters must be a list.')
        if any(not isinstance(f,dict) or f.get('field') in SENSITIVE_FIELDS for f in filters):raise AccessError('That field is not available in the dashboard.')
        at=args.get('at');start=args.get('from');window=int(args.get('window','0'))
        if kind=='metrics' and at is None:
            current=time.time();rounded=math.floor(current/10)*10
            at=rounded if rounded>bounds(current)[1] else current
        def calculate():
            if kind=='metrics':return store.metrics(filters,at,start)
            if kind=='series':return store.series(filters,int(args.get('interval','60')),window,at,start)
            if kind=='source-panels':return store.source_panels(filters,at,start)
            if kind=='channel-series':return store.channel_series(filters,int(args.get('interval','60')),window,args.get('group','mapped_channel'),at,start)
            if kind=='geo':return store.geo(filters,args.get('level','state'),window,at,start)
            if kind=='clients':return store.clients(filters,window,at,start)
            if kind=='networks':return store.networks(filters,args.get('group','provider'),window,at,start)
            if kind=='vod':return store.vod(filters,catalogue.snapshot(),args.get('search',''),args.get('category',''),args.get('sort','hours'),at,start)
            if kind=='options':
                field=args.get('field','')
                if field in SENSITIVE_FIELDS:raise AccessError('That field is not available in the dashboard.')
                return {'values':store.options(field,args.get('search',''),filters,at,start)}
            raise AccessError('Not found.',404)
        catalogue_version=(catalogue.status()['last_import'] or {}).get('id',0) if kind=='vod' else 0
        key=(bounds()[0],kind,tuple(sorted(args.items())),str(at),catalogue_version)
        return jsonify(cache.get(key,calculate))

    @app.get('/comparison')
    def comparison():
        path=root/'data'/'comparison'/'comparison.html'
        if not path.exists():raise AccessError('No saved comparison is available.',404)
        return Response(path.read_bytes(),content_type='text/html; charset=utf-8')

    return app
