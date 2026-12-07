"""Build a small local UA reference from the existing ETL lookup, without API calls."""
import argparse
import datetime as dt
import hashlib
import io
import json
from pathlib import Path
import re
import sys

ROOT=Path(__file__).resolve().parents[1]
sys.path.insert(0,str(ROOT))
from ua_lookup import DEFAULT_PATH,LocalUALookup,hints


def sync(source,dest=DEFAULT_PATH):
    import pyarrow as pa
    import pyarrow.parquet as pq
    before=source.stat();raw=source.read_bytes();after=source.stat()
    if (before.st_mtime_ns,before.st_size)!=(after.st_mtime_ns,after.st_size):
        raise ValueError('The shared lookup changed while reading. Retry after its refresh completes.')
    columns=['ua_hash','decode_status','confidence','brand','model','os_name']
    table=pq.read_table(io.BytesIO(raw),columns=columns)
    records=[];seen=set()
    for record in table.to_pylist():
        key=record['ua_hash']
        if not re.fullmatch('[0-9a-f]{64}',str(key)) or key in seen:
            raise ValueError('The shared lookup contains invalid or duplicate hashes.')
        seen.add(key);platform,os=hints(record)
        records.append({'ua_hash':key,'platform_hint':platform,'os_hint':os})
    if not records:raise ValueError('The shared lookup is empty; keeping the existing local copy.')
    metadata={'source':str(source),'source_sha256':hashlib.sha256(raw).hexdigest(),
              'synced_at_utc':dt.datetime.now(dt.timezone.utc).isoformat(),'entries':len(records),
              'adapter_version':1,'normalization':'ETL unquote_plus up to five passes, whitespace collapse, SHA-256'}
    compact=pa.Table.from_pylist(records).replace_schema_metadata({b'live_dash_ua_reference':json.dumps(metadata).encode()})
    dest.parent.mkdir(parents=True,exist_ok=True);staged=dest.with_suffix('.parquet.partial')
    try:
        pq.write_table(compact,staged,compression='zstd',use_dictionary=True)
        loaded=LocalUALookup(staged)
        if len(loaded.rows)!=len(records):raise ValueError('Local reference validation failed.')
        staged.replace(dest)
    finally:
        staged.unlink(missing_ok=True)
    return {**metadata,'saved':str(dest),'bytes':dest.stat().st_size}


if __name__=='__main__':
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--source',type=Path,default=Path(r'Z:\Vs - Code Work\ETL\output\device_decode\ua_decode_lookup_both_all.parquet'))
    args=parser.parse_args()
    print(json.dumps(sync(args.source),indent=2))
    print('Restart Live Dash to load this reference. No shared files were changed.')
