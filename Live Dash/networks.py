"""Exact cliIP breakdowns from CDN ASNs and a local, offline provider reference."""
import functools
import json
from pathlib import Path
import re
from urllib.parse import unquote
from metrics import filter_sql

REFERENCE=Path(__file__).resolve().parent/'data'/'reference'/'asn_lookup.json'
MISSING='ASN not reported'
UNRESOLVED='Provider not decoded'


def normalize_asn(value):
    value=unquote(str(value or '')).strip()
    value=re.sub(r'^AS\s*','',value,flags=re.I)
    if not re.fullmatch(r'[0-9]{1,10}',value):return ''
    number=int(value)
    return str(number) if 0<number<=4294967295 else ''


def clean(value):
    text=re.sub(r'\s+',' ',str(value or '')).strip()
    return '' if text.casefold() in {'','unknown','none','null','-','n/a'} else text


class ASNLookup:
    def __init__(self,path=REFERENCE):
        self.records={};self.metadata={};self.warning=''
        try:
            payload=json.loads(Path(path).read_text(encoding='utf-8'))
            if payload['metadata']['adapter_version']!=1 or not isinstance(payload['networks'],dict):raise ValueError('Unsupported ASN reference')
            for key,row in payload['networks'].items():
                if normalize_asn(key)!=key or not isinstance(row,dict):raise ValueError('Invalid ASN reference')
                self.records[key]={name:clean(row.get(name)) for name in ['provider','network_type','country']}
            self.metadata=payload['metadata']
        except (OSError,ValueError,KeyError,TypeError):
            self.records={};self.metadata={}
            self.warning='Provider names are unavailable. ASN counts still work; ask an administrator to refresh the local ASN reference.'

    def resolve(self,raw):
        asn=normalize_asn(raw)
        if not asn:return '',MISSING,'','',False,True
        row=self.records.get(asn,{})
        provider=row.get('provider','')
        return asn,provider or UNRESOLVED,row.get('network_type',''),row.get('country',''),bool(provider),False


@functools.lru_cache(maxsize=1)
def lookup():return ASNLookup()


def calculate_networks(con,start,end,filters,allowed,group='provider',reference=None):
    if group not in ('provider','asn'):raise ValueError('Choose ISP / provider or ASN.')
    import pyarrow as pa
    clause,params=filter_sql(filters,allowed);reference=reference or lookup()
    raw=con.execute(f'SELECT DISTINCT asn FROM requests WHERE _ts>=? AND _ts<? {clause}',[start,end,*params]).fetchall()
    dimensions=[]
    for (value,) in raw:
        asn,provider,kind,country,matched,missing=reference.resolve(value)
        dimensions.append({'raw_asn':value,'normalized_asn':asn,'provider':provider,'network_type':kind,'country':country,'matched':matched,'missing':missing})
    schema=pa.schema([('raw_asn',pa.string()),('normalized_asn',pa.string()),('provider',pa.string()),('network_type',pa.string()),('country',pa.string()),('matched',pa.bool_()),('missing',pa.bool_())])
    con.register('_network_dimensions',pa.Table.from_pylist(dimensions,schema=schema))
    key='provider' if group=='provider' else 'normalized_asn'
    try:
        rows=con.execute(f'''WITH scoped AS MATERIALIZED (
          SELECT nullif(r.cliIP,'') ip,d.normalized_asn,d.provider,d.network_type,d.country,d.matched,d.missing
          FROM (SELECT cliIP,asn FROM requests WHERE _ts>=? AND _ts<? {clause}) r
          JOIN _network_dimensions d ON r.asn IS NOT DISTINCT FROM d.raw_asn
        ) SELECT {key},grouping({key}),count(DISTINCT ip),count(*),
            list(DISTINCT normalized_asn) FILTER (WHERE normalized_asn!=''),
            list(DISTINCT provider),list(DISTINCT network_type) FILTER (WHERE network_type!=''),
            list(DISTINCT country) FILTER (WHERE country!=''),
            count(*) FILTER (WHERE matched),count(*) FILTER (WHERE missing),
            count(DISTINCT provider) FILTER (WHERE matched)
          FROM scoped GROUP BY GROUPING SETS (({key}),())''',[start,end,*params]).fetchall()
    finally:con.unregister('_network_dimensions')
    groups=[];totals={}
    for name,overall,ips,requests,asns,providers,kinds,countries,matched,missing,provider_count in rows:
        asns=sorted(asns or [],key=int);providers=sorted(providers or [])
        if overall:
            totals={'unique_cliip':ips,'requests':requests,'distinct_asns':len(asns),'decoded_providers':provider_count,
                    'provider_matched_requests':matched,'missing_asn_requests':missing}
        else:
            label=name if group=='provider' else ('AS'+name+' · '+providers[0] if name else 'Unknown ASN')
            groups.append({'name':label,'asns':asns,'providers':providers,'network_types':sorted(kinds or []),
                           'countries':sorted(countries or []),'unique_cliip':ips,'requests':requests})
    groups.sort(key=lambda row:(-row['unique_cliip'],-row['requests'],row['name']))
    return {'group':group,'groups':groups,'totals':totals,'from_ts':start,'to_ts_exclusive':end,
            'reference':{'entries':len(reference.records),'synced_at_utc':reference.metadata.get('synced_at_utc'),
                         'source':'Local ETL ASN lookup','warning':reference.warning},
            'definition':'Distinct non-empty cliIP per network across all matching HTTP statuses. Overall IPs are deduplicated separately.'}
