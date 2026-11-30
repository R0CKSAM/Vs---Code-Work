"""Lossless sample codec/projection benchmark; never alters shared inputs."""
from pathlib import Path
import csv
import json
import time
import pyarrow as pa
import pyarrow.parquet as pq

ROOT=Path(r'Y:\Veto Logs Backup\DO NOT DELETE\source=stream\year=2026\month=11\day=29')
OUT=Path(r'D:\Vs - Code Work\Reports\Dashboard_Storage_Benchmark_20261130')
OUT.mkdir(parents=True,exist_ok=True)
started=time.monotonic()
files=[pq.ParquetFile(p) for p in sorted(ROOT.glob('*.parquet'))]
source_bytes=sum(p.stat().st_size for p in ROOT.glob('*.parquet'))
source_rows=sum(f.metadata.num_rows for f in files)
groups=[(fi,rg) for fi,f in enumerate(files) for rg in range(f.num_row_groups)]
indices=sorted(set(round(i*(len(groups)-1)/15) for i in range(16)))
parts=[]
for index in indices:
 fi,rg=groups[index];parts.append(files[fi].read_row_group(rg).slice(0,65536))
sample=pa.concat_tables(parts)
minimum=['reqTimeSec','cliIP','reqHost','UA','reqPath','queryStr','statusCode','bytes','country','state','city','asn']
variants={'all_37_raw_columns':sample,'dashboard_12_columns':sample.select(minimum),
          'dashboard_plus_request_trace_13':sample.select(minimum+['reqId'])}
results=[]
for name,table in variants.items():
 for level in [3,9]:
  path=OUT/f'{name}_zstd{level}.parquet';t=time.monotonic()
  pq.write_table(table,path,compression='zstd',compression_level=level,row_group_size=131072,use_dictionary=True)
  verified=table.equals(pq.read_table(path));assert verified
  results.append(dict(variant=name,columns=table.num_columns,sample_rows=table.num_rows,
                      zstd_level=level,bytes=path.stat().st_size,exact_value_roundtrip=verified,
                      write_verify_seconds=round(time.monotonic()-t,2)))
  print(results[-1],flush=True)
baseline=next(r['bytes'] for r in results if r['variant']=='all_37_raw_columns' and r['zstd_level']==3)
for r in results:
 r['reduction_vs_sample_all37_zstd3_pct']=round(100*(1-r['bytes']/baseline),2)
 r['estimated_day_bytes_by_sample_ratio']=round(source_bytes*r['bytes']/baseline)
result=dict(source=str(ROOT),source_bytes=source_bytes,source_rows=source_rows,sample_rows=sample.num_rows,
            sampled_row_groups=len(indices),source_row_groups=len(groups),results=results,
            dashboard_columns=minimum,elapsed_seconds=round(time.monotonic()-started,1),
            caveat='Full-day sizes are estimates from sample ratios, not measured complete-day rewrites. Original master is already ZSTD. Exact roundtrip checks cover all selected values in the sample; dropping columns loses nonselected raw information.')
(OUT/'benchmark.json').write_text(json.dumps(result,indent=2))
with (OUT/'benchmark.csv').open('w',newline='',encoding='utf-8-sig') as f:
 w=csv.DictWriter(f,fieldnames=list(results[0]));w.writeheader();w.writerows(results)
print('Done:',result['elapsed_seconds'],'seconds')
