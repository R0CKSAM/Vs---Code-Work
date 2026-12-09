"""Unique cliIP by UA platform/OS, with the dashboard's ordered classification rules."""
import ast
import functools
import hashlib
import json
from pathlib import Path
import re
from urllib.parse import unquote
from metrics import filter_sql
from ua_lookup import LocalUALookup


class Condition:
    def __init__(self,sql):
        self.matchers=[]
        def replace(match):
            pattern=match[2].replace("''", "'")
            if pattern.startswith('%') and pattern.endswith('%') and not any(c in pattern[1:-1] for c in '%_'):
                text=pattern[1:-1];matcher=lambda value,text=text:text in value
            else:
                expression='^'+''.join('.*' if c=='%' else '.' if c=='_' else re.escape(c) for c in pattern)+'$'
                regex=re.compile(expression,re.S);matcher=lambda value,regex=regex:regex.fullmatch(value) is not None
            name='r'+str(len(self.matchers));self.matchers.append(matcher)
            return ('not ' if match[1] else '')+name
        expression=re.sub(r"\bUA\s+(NOT\s+)?LIKE\s+'((?:''|[^'])*)'",replace,sql,flags=re.I)
        expression=re.sub(r'\bAND\b','and',expression,flags=re.I)
        expression=re.sub(r'\bOR\b','or',expression,flags=re.I)
        self.tree=ast.parse(' '.join(expression.split()),mode='eval').body
        def validate(node):
            if isinstance(node,ast.Name) and re.fullmatch(r'r\d+',node.id) and int(node.id[1:])<len(self.matchers):return
            if isinstance(node,ast.BoolOp) and isinstance(node.op,(ast.And,ast.Or)):
                for child in node.values:validate(child)
                return
            if isinstance(node,ast.UnaryOp) and isinstance(node.op,ast.Not):validate(node.operand);return
            raise ValueError('Unsupported UA classification condition: '+sql)
        validate(self.tree)

    def matches(self,value):
        def check(node):
            if isinstance(node,ast.Name):return self.matchers[int(node.id[1:])](value)
            if isinstance(node,ast.UnaryOp):return not check(node.operand)
            return all(check(n) for n in node.values) if isinstance(node.op,ast.And) else any(check(n) for n in node.values)
        return check(self.tree)


class Classifier:
    def __init__(self,payload):
        self.payload=payload
        self.rules={key:[(Condition(r['condition']),r['label']) for r in payload['rules'][key]] for key in ('platform','os')}
        self.version=hashlib.sha256(json.dumps(payload,sort_keys=True).encode()).hexdigest()

    @functools.lru_cache(maxsize=32768)
    def classify(self,raw):
        value=unquote(str(raw or '')).strip()
        if value.lower() in {'','-','null','none','unknown','(null)','n/a'}:
            return self.payload['missing_label'],self.payload['missing_label'],True
        result=[]
        for key in ('platform','os'):
            result.append(next((label for condition,label in self.rules[key] if condition.matches(value)),self.payload['default_label']))
        return result[0],result[1],False


class HybridClassifier:
    def __init__(self,rules,lookup):
        self.rules=rules;self.lookup=lookup
        self.version=hashlib.sha256((rules.version+json.dumps(lookup.metadata,sort_keys=True)).encode()).hexdigest()

    @functools.lru_cache(maxsize=32768)
    def resolve(self,raw):
        platform,os,missing=self.rules.classify(raw)
        if missing:return platform,os,True,False,False
        found=self.lookup.find(raw)
        if found is None:return platform,os,False,False,False
        platform_hint,os_hint=found
        # Keep explicit platform signatures; enrich categories the Grafana rules cannot name.
        used=False
        if platform==self.rules.payload['default_label'] and platform_hint:
            platform=platform_hint;used=True
        # AFT identifies Fire TV even when an API reports the underlying Android OS.
        if os_hint and os!='FireOS':os=os_hint;used=True
        return platform,os,False,True,used

    def classify(self,raw):return self.resolve(raw)[:3]

    def metadata(self):
        available=bool(self.lookup.rows)
        return {'source':'Local ETL lookup + Grafana UA fallback' if available else 'Grafana UA fallback',
                'version':self.version,'normalization':self.lookup.metadata.get('normalization','URL-decode once'),
                'lookup_entries':len(self.lookup.rows),'lookup_synced_at_utc':self.lookup.metadata.get('synced_at_utc'),
                'warning':self.lookup.warning}


@functools.lru_cache(maxsize=1)
def classifier():
    rules=Classifier(json.loads((Path(__file__).resolve().parent/'client_ua_rules.json').read_text(encoding='utf-8')))
    return HybridClassifier(rules,LocalUALookup())


def calculate_clients(con,start,end,filters,allowed):
    import pyarrow as pa
    clause,params=filter_sql(filters,allowed);engine=classifier()
    raw=con.execute(f'SELECT DISTINCT UA FROM requests WHERE _ts>=? AND _ts<? {clause}',[start,end,*params]).fetchall()
    rows=[]
    for (ua,) in raw:
        platform,os,missing,matched,used=engine.resolve(ua)
        rows.append({'raw_ua':ua,'platform':platform,'operating_system':os,'missing':missing,'lookup_matched':matched,'lookup_used':used})
    schema=pa.schema([('raw_ua',pa.string()),('platform',pa.string()),('operating_system',pa.string()),('missing',pa.bool_()),('lookup_matched',pa.bool_()),('lookup_used',pa.bool_())])
    con.register('_client_ua_dimensions',pa.Table.from_pylist(rows,schema=schema))
    try:
        records=con.execute(f'''WITH scoped AS MATERIALIZED (
            SELECT nullif(r.cliIP,'') AS ip,nullif(r.device_id,'') AS device,d.platform,d.operating_system,d.missing,d.lookup_matched,d.lookup_used
            FROM (SELECT UA,cliIP,device_id FROM requests WHERE _ts>=? AND _ts<? {clause}) r
            JOIN _client_ua_dimensions d ON r.UA IS NOT DISTINCT FROM d.raw_ua
          ) SELECT platform,operating_system,count(DISTINCT ip),count(*),
              count(*) FILTER (WHERE missing),count(DISTINCT ip) FILTER (WHERE missing),
              grouping(platform),grouping(operating_system),count(*) FILTER (WHERE lookup_matched),count(*) FILTER (WHERE lookup_used),count(DISTINCT device)
            FROM scoped GROUP BY GROUPING SETS ((platform),(operating_system),())''',
            [start,end,*params]).fetchall()
    finally:con.unregister('_client_ua_dimensions')
    platforms=[];systems=[];totals={}
    for platform,os,ips,requests,missing,missing_ips,gp,go,matched,used,devices in records:
        if gp and go:
            totals={'unique_cliip':ips,'requests':requests,'requests_missing_ua':missing,'ips_seen_with_missing_ua':missing_ips,
                    'lookup_matched_requests':matched,'lookup_enriched_requests':used,'unique_devices':devices}
        elif not gp:platforms.append({'name':platform,'unique_cliip':ips,'unique_devices':devices,'requests':requests})
        else:systems.append({'name':os,'unique_cliip':ips,'unique_devices':devices,'requests':requests})
    for values in (platforms,systems):values.sort(key=lambda row:(-row['unique_cliip'],row['name']))
    return {'platforms':platforms,'operating_systems':systems,'totals':totals,'from_ts':start,'to_ts_exclusive':end,
            'classification':engine.metadata(),
            'definition':'Separate exact distinct non-empty cliIP and device_id counts per category across all matching HTTP statuses. Missing IDs are excluded from device counts; IP counts do not require a device ID.'}
