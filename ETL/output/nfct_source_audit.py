import sys
from pathlib import Path
from tempfile import TemporaryDirectory
from concurrent.futures import ProcessPoolExecutor
import duckdb
sys.path.insert(0,str(Path.cwd()/'ETL/src/tools'))
from merge_nfct_masters import export_source, merge, CLOCK_SQL

def main():
    root=Path(r"Z:\NFCT")
    names=["Non FCT Master 2026.xlsx", "Non FCT Master Apr'26 to Wk 44'26.xlsx", "Non FCT Master Jul'26 onwards.xlsx"]
    sources=sorted([root/name for name in names],key=lambda p:(p.stat().st_mtime_ns,p.name.casefold()))
    with TemporaryDirectory(prefix='nfct_audit_') as scratch:
        csvs=[Path(scratch)/f'{i}.csv' for i in range(3)]
        with ProcessPoolExecutor(max_workers=2) as pool:
            jobs=[pool.submit(export_source,source,i,output) for i,(source,output) in enumerate(zip(sources,csvs),1)]
            raw=0
            for source,job in zip(sources,jobs):
                count=job.result()
                raw+=count
                print(source.name,count,flush=True)
        with duckdb.connect(str(Path(scratch)/'audit.duckdb')) as db:
            db.execute("SET threads=2; SET memory_limit='2200MB'")
            stats=merge(db,[str(p) for p in csvs])
            print('SOURCE',raw,stats,'duplicates_removed',raw-stats[0],flush=True)
            db.read_parquet(str(root/'NFCT_Combined_Deduplicated.parquet')).create_view('p')
            print('PARQUET',db.execute('SELECT count(*),min("DATE"),max("DATE"),sum("Duration in Seconds") FROM p').fetchone(),flush=True)
            def clock(field):
                return CLOCK_SQL.format(field=field)
            def duration(field):
                return f"""coalesce(case when try_cast({field} AS DOUBLE) IS NOT NULL then round(try_cast({field} AS DOUBLE)*86400,3) end,
                    round(epoch(try_cast({field} AS INTERVAL)),3),
                    date_diff('millisecond', TIME '00:00:00', try_cast({field} AS TIME))/1000.0)"""
            db.execute(f"""CREATE TEMP VIEW expected AS SELECT day,try_cast(b AS INTEGER) AS month_value,c AS channel,start_at,end_at,
                {duration('f')} AS duration_value,g AS product,h AS raw_type,i AS theme,j AS display_channel,try_cast(k AS INTEGER) AS hour_value,
                {clock('l')} AS half_hour,m AS ad_type,n AS advertiser,round(try_cast(o AS DOUBLE),6) AS seconds_value,
                try_cast(p AS BIGINT) AS number_value,q AS inhouse,r AS column_r,s AS zone FROM combined""")
            db.execute(f"""CREATE TEMP VIEW actual AS SELECT "DATE", "Month","Channel",{clock('"START TIME"')},{clock('"END TIME"')},
                {duration('"DURATION"')},"PRODUCT","Raw TYPE","THEME","Channels","Hour",{clock('"Half an Hour"')},"Type","Advertiser",
                round("Duration in Seconds",6),"Number","Inhouse","Unnamed_18","Zone" FROM p""")
            core='1,2' # Full-row comparison plus separately comparing the deduplication key.
            for label, left, right in [('expected_only','expected','actual'),('parquet_only','actual','expected')]:
                print(label,db.execute(f'SELECT count(*) FROM (SELECT * FROM {left} EXCEPT ALL SELECT * FROM {right})').fetchone()[0],flush=True)
            select="SELECT day, upper(trim(channel)), start_at, end_at, upper(coalesce(trim(product),'')),upper(coalesce(trim(raw_type),'')),upper(coalesce(trim(theme),'')),upper(coalesce(trim(column_r),'')),upper(coalesce(trim(zone),'')) FROM "
            db.execute('CREATE TEMP VIEW actual_named AS SELECT a.* FROM actual a',[])
            names_for_actual=[col[0] for col in db.execute('DESCRIBE expected').fetchall()]
            db.execute('CREATE TEMP VIEW actual_keys('+','.join(names_for_actual)+') AS SELECT * FROM actual')
            for left,right in [('expected','actual_keys'),('actual_keys','expected')]:
                print('airing_key_only',left,db.execute(f'SELECT count(*) FROM ({select}{left} EXCEPT ALL {select}{right})').fetchone()[0],flush=True)
            print('source_seconds',db.execute('SELECT sum(seconds_value) FROM expected').fetchone()[0],flush=True)

if __name__=='__main__':
    main()
