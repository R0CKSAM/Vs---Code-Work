"""Refresh only the audience IP shards using verified FAST partitions."""
from pathlib import Path
import os
import re
import shutil
import sys
import duckdb

root=Path(__file__).resolve().parents[2]
sys.path.insert(0,str(root/'src/dashboards/audienceOpsDashboard'))
import generate_audience_ops as gen

work=root/'output/temp/request_platform'
master=root/'output/watch_hours/daily_tables/channel_ip_all_requests_daily.parquet'
before=master.stat().st_mtime_ns
target=work/master.name
dashboard=gen.DEFAULT_OUT
html=dashboard.read_text(encoding='utf-8')
tags=list(re.finditer(r'<script src="(veto_audience_operations_data_\w+/(?:base-)*\d+\.js)"></script>',html))
first=(dashboard.parent/tags[0][1]).read_text(encoding='utf-8')
cutoff=re.search(r'\["max_date"\]="([\d-]+)"',first)[1]
files=list(map(str,work.glob('*-fast.parquet')))
with duckdb.connect(config={'threads':3,'memory_limit':'1500MB','temp_directory':str(work/'spill')}) as db:
    db.read_parquet(str(master)).create_view('original')
    # The archive can include late arrivals outside the published snapshot.
    # Keep only matching membership keys and reject dates with missing keys.
    keys = ['source','log_date','channel_name','cliIP','country','state','city']
    condition = ' and '.join(f"coalesce(a.{k},'')=coalesce(b.{k},'')" for k in keys)
    for candidate in sorted(work.glob('*-fast.pending')):
        if not candidate.stat().st_size or candidate.with_suffix('.parquet').exists():
            continue
        day=candidate.name[:10]
        db.read_parquet(str(candidate)).create_view('raw_day',replace=True)
        db.sql(f"select * from original where source='fast' and log_date='{day}'").create_view('snapshot_day',replace=True)
        missing=db.sql(f"select count(*) from snapshot_day a anti join raw_day b on {condition}").fetchone()[0]
        extra=db.sql(f"select count(*) from raw_day b anti join snapshot_day a on {condition}").fetchone()[0]
        print(day,'missing',missing,'archive extras',extra,flush=True)
        if not missing:
            verified=candidate.with_suffix('.parquet')
            db.sql(f"select b.* from raw_day b semi join snapshot_day a on {condition}").write_parquet(str(verified),compression='zstd')
            files.append(str(verified))
    if '--verify-only' in sys.argv:
        sys.exit(0)
    db.read_parquet(files).create_view('updates')
    pending=db.sql("select distinct log_date,source from original where source='fast' except select distinct log_date,source from updates").fetchall()
    print(len(files),'verified partitions;',len(pending),'pending',flush=True)
    if '--commit' in sys.argv and pending:
        raise RuntimeError('Incomplete backfill')
    db.sql("""select * from original anti join (select distinct source,log_date from updates) using(source,log_date)
              union all by name select * replace(coalesce(city,'') as city,coalesce(state,'') as state,coalesce(country,'') as country) from updates""").write_parquet(str(target),compression='zstd')
    db.read_parquet(str(target)).create_view('rebuilt')
    counts="select source,log_date,channel_name,count(distinct nullif(trim(cliIP),'')) from {} group by all"
    assert sorted(db.sql(counts.format('original')).fetchall())==sorted(db.sql(counts.format('rebuilt')).fetchall())
# Retain the dashboard's non-IP data, including its original date cutoff.
data={}
for geo,field in enumerate(['all_request_ip_membership','all_request_geo_membership']):
    data[field]=gen.build_all_request_ip_membership(work,cutoff,bool(geo))
    print(field,len(data[field]['groups']),flush=True)
new_tags=gen.write_payload_shards({'data':data},dashboard)
folder=dashboard.parent/re.search('src="([^/]+)/',new_tags)[1]
start=folder/'0000.js'
content=start.read_text(encoding='utf-8')
assert content.startswith('window.__AUDIENCE_DATA__={};\nwindow.__AUDIENCE_DATA__["data"]={};\n')
start.write_text(content.split('\n',2)[2],encoding='utf-8')
retained=[]
prefix=('window.__AUDIENCE_DATA__["data"]["all_request_ip_membership"]','window.__AUDIENCE_DATA__["data"]["all_request_geo_membership"]')
for tag in tags:
    src=dashboard.parent/tag[1]
    raw=src.read_text(encoding='utf-8')
    if not any(key in raw for key in prefix):
        retained.append(tag[0])
        continue
    lines=[line for line in raw.splitlines() if not line.startswith(prefix)]
    if lines:
        dest=folder/('base-'+src.name)
        dest.write_text('\n'.join(lines),encoding='utf-8')
        retained.append(f'<script src="{folder.name}/{dest.name}"></script>')
assert master.stat().st_mtime_ns==before and dashboard.read_text(encoding='utf-8')==html
if '--commit' in sys.argv:
    backup=work/'original-membership.parquet'
    if not backup.exists():
        shutil.copy2(master,backup)
    os.replace(target,master)
updated=html[:tags[0].start()]+'\n'.join(retained+[new_tags])+html[tags[-1].end():]
stage=dashboard.with_suffix('.html.ip-new')
stage.write_text(updated,encoding='utf-8')
os.replace(stage,dashboard)
print('Published',dashboard)
