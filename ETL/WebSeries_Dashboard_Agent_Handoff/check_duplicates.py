from pathlib import Path
import duckdb,json,time
p=Path('Reports/WebSeries_20261210_20261211');c=duckdb.connect(str(p/'webseries_analysis.duckdb'),config={'threads':4,'memory_limit':'2GB'})
c.execute('create or replace table suspected_duplicates as select epoch,host,path,cliip,status,request_id,count(*) n from vod_segments group by all having count(*)>1')
files=[str(f) for f in Path(r'Y:\Veto Logs Backup\DO NOT DELETE\source=stream\year=2026\month=12\day=10').glob('*.parquet')]
cols=[r[0] for r in c.execute('describe select * from read_parquet(?,hive_partitioning=false)',[files]).fetchall()];hashcols=','.join('t."'+name+'"' for name in cols)
print('Verifying repeated request signatures against all original fields...',flush=True);t=time.time()
sql=f'''create or replace table duplicate_audit as select d.epoch,d.host,d.path,d.cliip,d.status,d.request_id,d.n,count(*) raw_rows,count(distinct hash({hashcols})) distinct_full_rows from read_parquet(?,hive_partitioning=false)t join suspected_duplicates d on try_cast(t.reqTimeSec as double)=d.epoch and lower(trim(t.reqHost))=d.host and lower(split_part(t.reqPath,'?',1))=d.path and lower(trim(t.cliIP))=d.cliip and try_cast(t.statusCode as integer)=d.status and coalesce(t.reqId,'')=d.request_id group by all'''
c.execute(sql,[files]);rows=c.execute('select count(*),sum(raw_rows-distinct_full_rows),sum(case when distinct_full_rows=1 then n-1 else 0 end) from duplicate_audit').fetchone();print(json.dumps({'groups':rows[0],'exact_duplicate_rows':int(rows[1]),'safe_removable_rows':int(rows[2]),'elapsed':round(time.time()-t,1)}));c.close()
