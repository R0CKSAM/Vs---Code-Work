"""Rebuild exact all-request IP membership for existing dates, checking each partition."""
from pathlib import Path
import sys
import time
from concurrent.futures import ThreadPoolExecutor
import duckdb
import vglive_deep_profile as profile

root = profile.ETL_ROOT
master = root / 'output/watch_hours/daily_tables/channel_ip_all_requests_daily.parquet'
work = root / 'output/temp/request_platform'
work.mkdir(parents=True, exist_ok=True)
archive = Path(sys.argv[1])
db = duckdb.connect(config={'threads': 5, 'memory_limit': '4GB'})
db.execute("create view old as select * from read_parquet("+profile.parquet_source_sql([master])+")")
def rebuild(item):
    day,source = item
    db = duckdb.connect(config={'threads':4,'memory_limit':'3GB'})
    db.execute("create view old as select * from read_parquet("+profile.parquet_source_sql([master])+")")
    profile.register_maps(db)
    dest = work / f'{day}-{source}.parquet'
    if dest.exists():
        return
    y,m,d = day.split('-')
    sub = f'source={source}/year={y}/month={m}/day={d}'
    files = list((archive/sub).glob('*.parquet')) or list((profile.DEFAULT_LAKE_FOLDER/sub).glob('*.parquet'))
    if not files:
        print('Missing',sub,flush=True)
        return
    start = time.time()
    db.execute(f"create or replace view lake_rows as select * from read_parquet({profile.parquet_source_sql(files)},hive_partitioning=true,union_by_name=true)")
    tmp = dest.with_suffix('.pending')
    query = profile.all_request_ip_sql('TRUE').replace("CASE WHEN source='fast' THEN", "CASE WHEN TRUE THEN")
    db.sql(query).write_parquet(str(tmp),compression='zstd')
    keys = "channel_name,coalesce(cliIP,''),coalesce(country,''),coalesce(state,''),coalesce(city,'')"
    mismatch = db.execute(f"""with a as (select {keys} from old where source=? and log_date=?),
        b as (select {keys} from read_parquet(?))
        select count(*) from ((from a except from b) union all (from b except from a))""",[source,day,str(tmp)]).fetchone()[0]
    if mismatch:
        print('Mismatch',day,source,mismatch,flush=True)
        return
    tmp.replace(dest)
    print(day,source,round(time.time()-start,1),flush=True)

items = db.execute("select distinct log_date,source from old where source='fast' order by 1 desc").fetchall()
with ThreadPoolExecutor(max_workers=2) as pool:
    list(pool.map(rebuild,items))
