"""Snapshot the existing ETL ASN cache locally. No IP lookups, API calls or shared writes."""
import argparse
import datetime as dt
import hashlib
import json
from pathlib import Path
import sys
ROOT=Path(__file__).resolve().parents[1];sys.path.insert(0,str(ROOT))
from networks import ASNLookup,REFERENCE,clean,normalize_asn


def sync(source,dest=REFERENCE):
    before=source.stat();raw=source.read_bytes();after=source.stat()
    if (before.st_size,before.st_mtime_ns)!=(after.st_size,after.st_mtime_ns):raise ValueError('The source changed while reading; retry after its refresh completes.')
    cache=json.loads(raw.decode('utf-8-sig'))
    if not isinstance(cache,dict):raise ValueError('Expected an ASN-keyed JSON lookup.')
    records={}
    for key,row in cache.items():
        asn=normalize_asn(key)
        if not asn:continue
        if not isinstance(row,dict):raise ValueError('Invalid ASN lookup record.')
        if asn in records:raise ValueError('Duplicate normalized ASN in source.')
        number=normalize_asn(row.get('as_number'))
        if number and number!=asn:raise ValueError('ASN key and record disagree.')
        resolved=str(row.get('status') or row.get('lookup_status') or '').casefold()=='ok'
        records[asn]={'provider':clean(row.get('as_name')) if resolved else '',
                      'network_type':clean(row.get('asn_type')) if resolved else '',
                      'country':clean(row.get('as_country')) if resolved else ''}
    if not records:raise ValueError('Empty ASN reference; keeping the previous local copy.')
    metadata={'adapter_version':1,'source':str(source),'source_sha256':hashlib.sha256(raw).hexdigest(),
              'synced_at_utc':dt.datetime.now(dt.timezone.utc).isoformat(),'entries':len(records),
              'named_entries':sum(bool(row['provider']) for row in records.values())}
    dest.parent.mkdir(parents=True,exist_ok=True);staged=dest.with_suffix('.json.partial')
    try:
        staged.write_text(json.dumps({'metadata':metadata,'networks':records},ensure_ascii=False,separators=(',',':')),encoding='utf-8')
        check=ASNLookup(staged)
        if len(check.records)!=len(records):raise ValueError('Local reference failed validation.')
        staged.replace(dest)
    finally:staged.unlink(missing_ok=True)
    return {**metadata,'saved':str(dest),'bytes':dest.stat().st_size}


if __name__=='__main__':
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--source',type=Path,default=Path(r'Z:\Vs - Code Work\ETL\data\asn\ip2location_asn_cache.json'))
    args=parser.parse_args();print(json.dumps(sync(args.source),indent=2));print('Restart Live Dash to load the local snapshot.')
