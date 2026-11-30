"""Read-only sampled schema/parameter inventory. Never exports identifier values."""
from collections import Counter
from pathlib import Path
from urllib.parse import parse_qsl
import json
import pyarrow.parquet as pq

ROOT=Path(r'Y:\Veto Logs Backup\DO NOT DELETE\source=stream\year=2026')
OUT=Path(r'D:\Vs - Code Work\Reports\Try_Grafana_Field_Audit_20261130')
files=[]
for month in sorted(ROOT.glob('month=*')):
    days=sorted(month.glob('day=*'))
    for day in [days[0],days[-1]] if days else []:
        candidates=sorted(day.glob('*.parquet'))
        if candidates: files.append(candidates[0])
files+=sorted((ROOT/'month=11'/'day=24').glob('*.parquet'))
files=list(dict.fromkeys(files))
schemas=[]
for path in files:
    file=pq.ParquetFile(path)
    schemas.append(dict(file=str(path.relative_to(ROOT)),rows=file.metadata.num_rows,
                        schema={f.name:str(f.type) for f in file.schema_arrow}))
print('Schema samples:',len(schemas),flush=True)
counts=Counter();nonblank=Counter();seen=0;per_file=[];key_examples={}
for path in sorted((ROOT/'month=11'/'day=24').glob('*.parquet')):
    file=pq.ParquetFile(path)
    cols=[c for c in ['queryStr','cmcd','UA','bytes','statusCode','reqPath','reqTimeSec','reqId','city'] if c in file.schema_arrow.names]
    n=0;params=Counter()
    for batch in file.iter_batches(batch_size=25000,columns=cols):
        for row in batch.to_pylist():
            seen+=1;n+=1
            for col,value in row.items():
                if value is not None and str(value).strip(): nonblank[col]+=1
            keys={k:v for k,v in parse_qsl(str(row.get('queryStr') or '').lstrip('?'),keep_blank_values=True)}
            for key,value in keys.items():
                counts[key]+=1;params[key]+=1
                if value.strip():nonblank['parameter:'+key]+=1
        if n>=50000:break
    per_file.append(dict(file=path.name,sample_rows=n,query_parameter_counts=dict(params)))
    print(path.name,n,'sample rows',flush=True)
result=dict(scope='Sampled file footers across month endpoints; first up to 50000 rows per 24 November file. Not a full-year population audit.',
            schemas=schemas,sample_rows=seen,query_parameter_counts=dict(counts.most_common()),
            nonblank_counts=dict(nonblank),per_file=per_file)
(OUT/'master_parameter_inventory.json').write_text(json.dumps(result,indent=2),encoding='utf-8')
print('Common fields:',sorted(set.intersection(*(set(x['schema']) for x in schemas))))
print('Union fields:',sorted(set.union(*(set(x['schema']) for x in schemas))))
print('Parameter names/counts:',counts.most_common(25))
print('Nonblank counts:',dict(nonblank))
