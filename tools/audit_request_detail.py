"""Read-only request_detail field/grain audit; exports aggregate evidence only."""
from pathlib import Path
from collections import Counter
from datetime import datetime, timezone
from urllib.parse import parse_qsl
from zoneinfo import ZoneInfo
import csv
import json
import time
import pyarrow.parquet as pq
import duckdb

ROOT=Path(r'Y:\Veto Logs Backup\DO NOT DELETE\source=Try\request_detail')
MASTER=Path(r'Y:\Veto Logs Backup\DO NOT DELETE\source=stream\year=2026\month=11\day=29')
OUT=Path(r'D:\Vs - Code Work\Reports\Request_Detail_Audit_20261130')
OUT.mkdir(exist_ok=True,parents=True)
started=time.monotonic()
files=sorted(ROOT.glob('*.parquet'))
inventory=[]
for p in files:
 f=pq.ParquetFile(p);inventory.append(dict(file=p.name,bytes=p.stat().st_size,rows=f.metadata.num_rows,schema={x.name:str(x.type) for x in f.schema_arrow}))
(OUT/'inventory.json').write_text(json.dumps(inventory,indent=2))
master=[dict(file=p.name,bytes=p.stat().st_size,rows=pq.ParquetFile(p).metadata.num_rows) for p in sorted(MASTER.glob('*.parquet'))]
con=duckdb.connect(config={'threads':2,'memory_limit':'2GB','temp_directory':str(OUT/'scratch')})
con.read_parquet([str(p) for p in files],hive_partitioning=False).create_view('detail')
cols=list(inventory[0]['schema']);expressions=['count(*) AS rows']
for i,col in enumerate(cols):
 q='"'+col+'"'
 expressions.append(f"count(*) FILTER(WHERE {q} IS NOT NULL AND trim(cast({q} AS VARCHAR))!='') AS c{i}")
print(f'Auditing {sum(i["rows"] for i in inventory):,} detailed requests, {len(cols)} columns',flush=True)
row=con.execute('SELECT '+','.join(expressions)+' FROM detail').fetchone()
total=row[0];fields=[dict(field=c,type=inventory[0]['schema'][c],populated_rows=row[i+1],missing_pct=round(100*(total-row[i+1])/total,4)) for i,c in enumerate(cols)]
with (OUT/'field_completeness.csv').open('w',newline='',encoding='utf-8-sig') as f:
 w=csv.DictWriter(f,fieldnames=list(fields[0]));w.writeheader();w.writerows(fields)
print('Field scan complete',flush=True)
sql="""SELECT count(*) AS raw_requests, min(request_ist) AS first_ist,max(request_ist) AS last_ist,
 count(*) FILTER(WHERE request_ist < TIMESTAMP '2026-11-29' OR request_ist >= TIMESTAMP '2026-11-30') AS outside_29nov_ist,
 count(*) FILTER(WHERE request_ist IS NULL) AS invalid_ist,
 count(*) FILTER(WHERE statusCode IS NOT NULL AND try_cast(statusCode AS INTEGER) IS NULL) AS invalid_status,
 count(*) FILTER(WHERE bytes IS NOT NULL AND try_cast(bytes AS BIGINT) IS NULL) AS invalid_bytes,
 count(*) FILTER(WHERE reqTimeSec IS NOT NULL AND try_cast(reqTimeSec AS DOUBLE) IS NULL) AS invalid_epoch,
 count(distinct cliIP) AS unique_ips,
 count(distinct nullif(trim(device_id),'')) AS nonblank_device_ids,
 count(distinct nullif(trim(session_id),'')) AS nonblank_session_ids,
 count(*) FILTER(WHERE reqPath LIKE '%.ts') AS broad_ts_requests,
 count(*) FILTER(WHERE reqPath LIKE '%.m3u8' AND try_cast(statusCode AS INTEGER) IN (200,206)) AS successful_manifest_requests,
 sum(try_cast(bytes AS BIGINT)) FILTER(WHERE reqPath LIKE '%.ts' AND try_cast(statusCode AS INTEGER) IN (200,206)) AS successful_ts_bytes,
 count(*) FILTER(WHERE device_id IS NOT NULL AND reqPath LIKE '%.ts') AS ts_rows_with_device_id,
 count(*) FILTER(WHERE session_id IS NOT NULL AND reqPath LIKE '%.ts') AS ts_rows_with_session_id
 FROM detail"""
r=con.execute(sql);stats=dict(zip([x[0] for x in r.description],r.fetchone()))
mapping={'device_id':'device_id','session_id':'session_id','channel_name':'channel_name','channel':'channel','content_title':'content_title','content_type':'content_type','category_name':'category_name','app_platform':'platform','app_device':'device'}
errors=Counter();sample=0
for file in files:
 for batch in pq.ParquetFile(file).iter_batches(batch_size=25000,columns=['queryStr','reqTimeSec','request_ist',*mapping]):
  for record in batch.to_pylist():
   sample+=1;params={}
   for k,v in parse_qsl(str(record['queryStr'] or '').lstrip('?'),keep_blank_values=True):params.setdefault(k.lower(),v.strip() or None)
   for col,key in mapping.items():
    if record[col]!=params.get(key):errors[col]+=1
   try:
    expected=datetime.fromtimestamp(float(record['reqTimeSec']),timezone.utc).astimezone(ZoneInfo('Asia/Kolkata')).replace(tzinfo=None)
    if abs((expected-record['request_ist']).total_seconds())>.001:errors['request_ist']+=1
   except (ValueError,TypeError,OverflowError):errors['timestamp_sample_invalid']+=1
  if sample>=100000:break
  if sample>=100000:break
 if sample>=100000:break
result=dict(source=str(ROOT),files=inventory,rows=total,columns=len(cols),fields=fields,stats=stats,
 master_current_files=master,master_current_rows=sum(r['rows'] for r in master),
 extraction_sample_rows=sample,extraction_mismatch_counts=dict(errors),elapsed_seconds=round(time.monotonic()-started,1),
 note='Full-file field/numeric/date scans; extraction parity checked only on first 100000 rows. Raw identifiers not exported. Count parity alone does not prove row-for-row equality.')
(OUT/'audit.json').write_text(json.dumps(result,indent=2,default=str))
print(json.dumps({k:v for k,v in result.items() if k not in ['files','fields']},default=str),flush=True)
