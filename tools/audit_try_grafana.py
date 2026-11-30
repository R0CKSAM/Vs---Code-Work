"""Read-only completeness audit of the Try reporting extract."""
import csv
import json
import time
from pathlib import Path
import duckdb
import pyarrow.parquet as pq

ROOT = Path(r'Y:\Veto Logs Backup\DO NOT DELETE\source=Try')
OUT = Path(r'D:\Vs - Code Work\Reports\Try_Grafana_Field_Audit_20261130')
OUT.mkdir(parents=True, exist_ok=True)
started = time.monotonic()
files = sorted(ROOT.glob('*.parquet'))
inventory = []
for p in files:
    f = pq.ParquetFile(p)
    inventory.append(dict(file=p.name, bytes=p.stat().st_size, rows=f.metadata.num_rows,
                          schema={field.name: str(field.type) for field in f.schema_arrow}))
(OUT / 'inventory.json').write_text(json.dumps(inventory, indent=2), encoding='utf-8')
columns = list(inventory[0]['schema'])
assert all(i['schema'] == inventory[0]['schema'] for i in inventory), 'Schema varies; inspect inventory'
con = duckdb.connect()
con.execute("SET memory_limit='2GB'")
con.execute('SET threads=2')
scratch = OUT / 'scratch'
scratch.mkdir(exist_ok=True)
con.execute('SET temp_directory=?', [str(scratch)])
con.read_parquet([str(p) for p in files], union_by_name=True, filename=True).create_view('src')
expr = ['count(*) AS source_rows']
for i, col in enumerate(columns):
    q = '"' + col.replace('"', '""') + '"'
    expr += [f'count({q}) AS n{i}',
             f"count(*) FILTER (WHERE {q} IS NOT NULL AND trim(cast({q} AS VARCHAR))='') AS b{i}",
             f'approx_count_distinct({q}) AS a{i}']
print(f'Profiling {len(files)} files / {sum(i["rows"] for i in inventory):,} rows', flush=True)
row = con.execute('SELECT ' + ','.join(expr) + ' FROM src').fetchone()
total, records = row[0], []
for i, col in enumerate(columns):
    count, blank, cardinality = row[1+i*3:4+i*3]
    records.append(dict(field=col, type=inventory[0]['schema'][col], rows=total,
                        populated_rows=count-blank, missing_rows=total-count+blank,
                        missing_pct=round((total-count+blank)*100/total, 3),
                        approximate_distinct=cardinality))
with (OUT / 'field_completeness.csv').open('w', newline='', encoding='utf-8-sig') as f:
    writer = csv.DictWriter(f, fieldnames=list(records[0])); writer.writeheader(); writer.writerows(records)
print('Completeness complete', flush=True)
daily = con.execute('''SELECT date_ist, count(*) AS aggregate_rows,
    min(time_ist)::VARCHAR AS first_bucket, max(time_ist)::VARCHAR AS last_bucket,
    count(distinct time_ist) AS represented_bucket_starts,
    min((epoch(bucket_end_ist)-epoch(bucket_start_ist)+86400)%86400) AS min_bucket_seconds,
    max((epoch(bucket_end_ist)-epoch(bucket_start_ist)+86400)%86400) AS max_bucket_seconds,
    sum(http_requests) AS http_requests, sum(estimated_watch_seconds) AS estimated_watch_seconds,
    count(*) FILTER(WHERE http_requests<0 OR estimated_watch_seconds<0) AS negative_rows,
    count(*) FILTER(WHERE estimated_watch_seconds>0 AND http_requests=0) AS positive_time_zero_requests,
    count(*) FILTER(WHERE estimated_watch_seconds % 6 != 0) AS seconds_not_multiple_of_6,
    count(*) FILTER(WHERE estimated_watch_seconds>http_requests*6) AS seconds_above_6_per_request
    FROM src GROUP BY date_ist ORDER BY try_strptime(date_ist,'%d-%m-%y')''').fetchdf().to_dict('records')
examples = {}
for col in ['req_host','channel','content_key','candidate_id','country','state','city','asn','isp','OS','Platform']:
    q = '"'+col+'"'
    examples[col] = [dict(value=v, aggregate_rows=n) for v,n in con.execute(
        f'SELECT {q}, count(*) AS n FROM src WHERE {q} IS NOT NULL GROUP BY 1 ORDER BY n DESC LIMIT 8').fetchall()]
result = dict(source=str(ROOT), files=len(files), source_rows=total,
              total_bytes=sum(i['bytes'] for i in inventory), columns=records,
              daily=daily, examples=examples, elapsed_seconds=round(time.monotonic()-started, 1),
              scope_note='Aggregate rows are not raw requests. Cardinalities are approximate diagnostics.')
(OUT / 'profile.json').write_text(json.dumps(result, indent=2, default=str), encoding='utf-8')
with (OUT / 'daily_coverage.csv').open('w', newline='', encoding='utf-8-sig') as f:
    w=csv.DictWriter(f,fieldnames=list(daily[0]));w.writeheader();w.writerows(daily)
print(json.dumps(dict(rows=total, seconds=result['elapsed_seconds'], fields=records),default=str),flush=True)
