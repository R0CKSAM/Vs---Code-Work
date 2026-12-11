from pathlib import Path
import json,duckdb
p=Path('Reports/WebSeries_20261210_20261211');c=duckdb.connect(str(p/'webseries_analysis.duckdb'))
c.execute('create or replace table catalogue as select * from read_json_auto(?)',[str(p/'cms_webseries_catalogue.json')]);c.execute('create or replace table cms as select unnest(records, recursive:=true) from catalogue')
c.execute('create or replace table mapped as select v.*,c.* exclude(video_key) from vod_segments v join cms c using(video_key)')
print('Totals',c.execute('select is_teaser,count(*),count(distinct cliip),count(distinct video_key),count(*)*6.0/3600 from mapped group by 1').fetchall())
print('All',c.execute('select count(*),count(distinct cliip),count(distinct video_key) from mapped').fetchall())
print('Building dashboard comparison...',flush=True)
c.execute('''create or replace table dashboard_series as select lower(content_code) video_key,lower(trim(cli_ip)) cliip,try_cast(segment_count as bigint) segment_count,try_cast(successful_segment_count as bigint) successful_segment_count from read_csv(?,header=true,all_varchar=true) where log_date='2026-12-10' and lower(content_code) in(select video_key from cms)''',['Z:/Vs - Code Work/ETL/output/exports/vod_stream_query_events_2026-12-10.csv'])
print('Dashboard',c.execute('select sum(segment_count),count(distinct cliip),count(distinct video_key) from dashboard_series').fetchall())
print('Comparison',c.execute('''with r as(select video_key,count(*) n,count(distinct cliip) ips from mapped group by 1),d as(select video_key,sum(segment_count)n,count(distinct cliip)ips from dashboard_series group by 1)select count(*) filter(where coalesce(r.n,0)<>coalesce(d.n,0)) differing_keys,sum(coalesce(r.n,0)-coalesce(d.n,0)) request_difference,count(*)filter(where coalesce(r.ips,0)<>coalesce(d.ips,0)) differing_ip_counts from r full outer join d using(video_key)''').fetchall());c.close()
