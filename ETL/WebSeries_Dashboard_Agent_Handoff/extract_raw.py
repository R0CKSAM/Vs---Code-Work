from pathlib import Path
import json,duckdb,time
from datetime import datetime,timedelta
from zoneinfo import ZoneInfo
out=Path('Reports/WebSeries_20261210_20261211');out.mkdir(exist_ok=True)
p=Path(r'Y:\Veto Logs Backup\DO NOT DELETE\source=stream\year=2026\month=12\day=10');files=[str(x) for x in sorted(p.glob('*.parquet'))]
start=datetime(2026,12,10,tzinfo=ZoneInfo('Asia/Kolkata'));lo=start.timestamp();hi=(start+timedelta(days=1)).timestamp();t=time.time()
c=duckdb.connect(str(out/'webseries_analysis.duckdb'),config={'threads':4,'memory_limit':'2GB','temp_directory':str(out/'scratch')})
def run(sql,args=None):return c.execute(sql,args or [])
print('Checking daily timestamps and coverage...',flush=True)
coverage=run('''select count(*) total_rows,count(*) filter(where try_cast(reqTimeSec as double) is null) invalid_timestamps,min(try_cast(reqTimeSec as double)) first_epoch,max(try_cast(reqTimeSec as double)) last_epoch,count(*) filter(where try_cast(reqTimeSec as double)>=? and try_cast(reqTimeSec as double)<?) rows_in_day from read_parquet(?,hive_partitioning=false)''',[lo,hi,files]).fetchdf().to_dict('records')[0]
coverage['first_ist']=datetime.fromtimestamp(coverage['first_epoch'],ZoneInfo('Asia/Kolkata')).isoformat();coverage['last_ist']=datetime.fromtimestamp(coverage['last_epoch'],ZoneInfo('Asia/Kolkata')).isoformat();coverage['files']=[{'path':str(x),'bytes':x.stat().st_size} for x in p.glob('*.parquet')];print(json.dumps(coverage),flush=True)
catalogue=json.loads((out/'cms_webseries_catalogue.json').read_text(encoding='utf-8'));c.execute('create or replace table cms_keys(video_key varchar)');c.executemany('insert into cms_keys values (?)',[(r['video_key'],) for r in catalogue['records']])
print('Reading raw VOD / matched-series TS segments (one scan; shared files stay read-only)...',flush=True)
run(r'''create or replace table vod_segments as with raw as (
select try_cast(reqTimeSec as double) epoch,lower(trim(coalesce(reqHost,''))) host,lower(split_part(coalesce(reqPath,''),'?',1)) path,
case when lower(trim(coalesce(cliIP,''))) in ('','-','null','undefined','unknown','unknown / na') then null else lower(trim(cliIP)) end cliip,
try_cast(statusCode as integer) status,coalesce(reqId,'') request_id
from read_parquet(?,hive_partitioning=false) where try_cast(reqTimeSec as double)>=? and try_cast(reqTimeSec as double)<?),
seg as (select *,coalesce(nullif(regexp_extract(split_part(ltrim(path,'/'),'/',4),'^[a-z0-9]{8}$',0),''),nullif(regexp_extract(regexp_extract(path,'([^/]+)$',1),'^([a-z0-9]{8})_',1),''),nullif(regexp_extract(host,'^([a-z0-9]{8})veto-vod\.',1),''),'') video_key from raw where regexp_matches(path,'\.ts$'))
select * from seg where regexp_matches(host,'(^|[.-])vod([.-]|$)') or video_key in(select video_key from cms_keys)''',[files,lo,hi])
summary=run('''select count(*) segment_requests,count(distinct cliip) distinct_cliip,count(distinct video_key) video_keys,count(*)filter(where status in(200,206)) successful_requests,count(*)filter(where cliip is null) missing_ip from vod_segments''').fetchdf().to_dict('records')[0]
duplicates=run('''select coalesce(sum(n-1),0) from(select count(*) n from vod_segments where request_id<>'' group by epoch,host,path,cliip,status,request_id having count(*)>1)''').fetchone()[0]
summary['exact_duplicate_request_rows']=int(duplicates);summary['elapsed_seconds']=round(time.time()-t,2);coverage['vod_scope']=summary
(out/'raw_coverage.json').write_text(json.dumps(coverage,indent=2),encoding='utf-8');print(json.dumps(summary),flush=True);c.close()
