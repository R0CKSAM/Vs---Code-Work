"""Portable channel tags using the reviewed vglive_core mapping snapshot."""
import functools
import hashlib
import json
from pathlib import Path
import re
from urllib.parse import unquote

DERIVED_FIELDS=['mapped_channel','channel_candidate','channel_tag_source']
ALGORITHM='vglive-core-channel-v2'


def token(value):
    return unquote(str(value or '')).strip().strip('/').strip().lower()


def literal(value):
    return "'"+str(value).replace("'","''")+"'"


class ChannelMapper:
    def __init__(self,payload):
        self.payload=payload
        self.hosts=self._dict(payload['host_map'].items())
        self.paths=self._dict(payload['path_map'].items())
        pairs={}
        for item in payload['host_candidate_map']:
            key=(token(item['host']),token(item['candidate']))
            if key in pairs and pairs[key]!=item['label']:raise ValueError('Conflicting host/path channel labels')
            pairs[key]=str(item['label'])
        self.pairs=pairs
        self.skip=set(payload['skip_path_segments'])
        if not all(isinstance(x,str) for x in self.skip):raise ValueError('Invalid skipped path segments')
        stable={'hosts':self.hosts,'paths':self.paths,
                'pairs':sorted((h,c,v) for (h,c),v in self.pairs.items()),'skip':sorted(self.skip),'algorithm':ALGORITHM}
        self.version=hashlib.sha256(json.dumps(stable,sort_keys=True).encode()).hexdigest()

    @staticmethod
    def _dict(items):
        result={}
        for key,value in items:
            if not isinstance(key,str) or not isinstance(value,str) or not value:
                raise ValueError('Channel keys and labels must be non-empty strings')
            key=token(key)
            if key in result and result[key]!=value:raise ValueError('Conflicting channel labels')
            result[key]=value
        return result

    @functools.lru_cache(maxsize=8192)
    def candidate(self,path):
        # Matches channel_candidate_sql() in the shared profile code exactly.
        if path is None:return ''
        if 'vglive-sk-' in path:
            match=re.search(r'(vglive-sk-[0-9]+)',path)
            value=match[1] if match else ''
        elif '/' in path:
            parts=path.lstrip('/').split('/')
            value=parts[1] if parts[0].lower() in self.skip and len(parts)>1 else parts[0]
        else:
            match=re.search(r'([^/]+)\.ts$',path)
            value=re.sub(r'[_-]?(1080p?|720p?|480p?|360p?|\d+)$','',match[1] if match else '')
        return value.lower()

    @functools.lru_cache(maxsize=8192)
    def resolve(self,host,candidate):
        host=token(host);candidate=token(candidate)
        if (host,candidate) in self.pairs:return self.pairs[(host,candidate)],'host_and_path'
        if host in self.hosts:return self.hosts[host],'host'
        if candidate in self.paths:return self.paths[candidate],'path'
        return 'Other','unmapped'

    def tags(self,host,path):
        candidate=self.candidate(path)
        label,rule=self.resolve(host,candidate)
        return {'mapped_channel':label,'channel_candidate':candidate,'channel_tag_source':rule}

    def metadata(self):
        return {'source_file':self.payload.get('source_file'),
                'source_sha256':self.payload.get('source_sha256'),
                'synced_at_utc':self.payload.get('synced_at_utc'),
                'version':self.version,'host_rules':len(self.hosts),
                'host_path_rules':len(self.pairs),'path_rules':len(self.paths)}

    def install_sql(self,con):
        # Extract candidates with the same vectorized SQL as the shared profile.
        skips=','.join(literal(x) for x in sorted(self.skip))
        con.execute(f"""CREATE OR REPLACE TEMP MACRO _tag_candidate(p) AS coalesce(lower(
            CASE WHEN p LIKE '%vglive-sk-%' THEN regexp_extract(p,'(vglive-sk-[0-9]+)',1)
            WHEN p LIKE '%/%' THEN CASE WHEN lower(split_part(ltrim(p,'/'),'/',1)) IN ({skips})
                THEN split_part(ltrim(p,'/'),'/',2) ELSE split_part(ltrim(p,'/'),'/',1) END
            ELSE regexp_replace(regexp_extract(p,'([^/]+)\\.ts$',1),'[_-]?(1080p?|720p?|480p?|360p?|\\d+)$','') END),'')""")

    def apply_existing(self,con):
        import pyarrow as pa
        self.install_sql(con)
        con.execute('UPDATE requests SET channel_candidate=_tag_candidate(reqPath)')
        pairs=con.execute('SELECT DISTINCT reqHost,channel_candidate FROM requests').fetchall()
        rows=[]
        for host,candidate in pairs:
            label,rule=self.resolve(host,candidate)
            rows.append({'raw_host':host,'candidate':candidate,'label':label,'rule':rule})
        schema=pa.schema([(name,pa.string()) for name in ['raw_host','candidate','label','rule']])
        con.register('_channel_dimensions',pa.Table.from_pylist(rows,schema=schema))
        try:
            con.execute('''UPDATE requests AS r SET mapped_channel=d.label,channel_tag_source=d.rule
                FROM _channel_dimensions d WHERE r.reqHost IS NOT DISTINCT FROM d.raw_host
                AND r.channel_candidate IS NOT DISTINCT FROM d.candidate''')
        finally:
            con.unregister('_channel_dimensions')
        return len(rows)


@functools.lru_cache(maxsize=1)
def current_mapper():
    path=Path(__file__).resolve().parent/'channel_mapping.json'
    return ChannelMapper(json.loads(path.read_text(encoding='utf-8')))
