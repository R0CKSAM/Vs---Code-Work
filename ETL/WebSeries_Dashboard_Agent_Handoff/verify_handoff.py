"""Read-only, portable checks: python verify_handoff.py. No CMS/S3 access."""
from pathlib import Path
from datetime import datetime
from zoneinfo import ZoneInfo
import json, math
import duckdb

root = Path(__file__).resolve().parent
lo = datetime(2026,12,10,tzinfo=ZoneInfo('Asia/Kolkata')).timestamp()
hi = datetime(2026,12,11,tzinfo=ZoneInfo('Asia/Kolkata')).timestamp()
con = duckdb.connect(str(root/'webseries_analysis.duckdb'),read_only=True)
try:
    sql = (root/'dashboard_scope_totals.sql').read_text()
    expected = {
        'episodes': (441,40059,66.765,40052,85,20),
        'teasers': (257,104220,173.7,104220,34,25),
        'both': (591,144279,240.465,144272,119,25),
    }
    checks=[]
    for mode,(ips,n,hours,successful,keys,series) in expected.items():
        actual=con.execute(sql,[lo,hi,mode,False]).fetchone()
        assert (actual[0],actual[1],actual[3],actual[5],actual[6]) == (ips,n,successful,keys,series)
        assert math.isclose(actual[2],hours,abs_tol=1e-9)
        actual_success=con.execute(sql,[lo,hi,mode,True]).fetchone()
        assert actual_success[1] == successful
        assert math.isclose(actual_success[2],successful*6.0/3600,abs_tol=1e-9)
        checks.append(mode+' and successful-only totals: PASS')
    empty=con.execute(sql,[hi,hi+86400,'both',False]).fetchone()
    assert empty[0]==0 and empty[1]==0 and empty[2]==0
    checks.append('Empty date scope: PASS')
    for start,end in [(lo-1,lo),(hi,hi+1)]:
        assert con.execute(sql,[start,end,'both',False]).fetchone()[1]==0
    checks.append('Exclusive end and no adjacent-day leakage: PASS')
    grouped=con.execute((root/'dashboard_webseries_query.sql').read_text(),[lo,hi,False,False]).fetchall()
    assert len(grouped)==26
    assert sum(r[4] for r in grouped)==40059
    assert math.isclose(sum(r[5] for r in grouped),66.765,abs_tol=1e-9)
    checks.append('26 series including zero-activity entries: PASS')
    assert con.execute('SELECT count(*)-count(DISTINCT video_key) FROM cms').fetchone()[0]==0
    checks.append('One CMS mapping per video key: PASS')
    assert con.execute('SELECT sum(raw_rows-distinct_full_rows) FROM duplicate_audit').fetchone()[0]==0
    checks.append('Confirmed full-row duplicates zero: PASS')
    # Recheck every active per-key result against the staged original export.
    mismatch=con.execute('''WITH r AS (
        SELECT video_key,count(*) n,count(DISTINCT cliip) ips FROM mapped GROUP BY 1
    ), d AS (
        SELECT video_key,sum(segment_count) n,count(DISTINCT cliip) ips
        FROM dashboard_series GROUP BY 1
    ) SELECT count(*) FROM r FULL JOIN d USING(video_key)
      WHERE coalesce(r.n,0)<>coalesce(d.n,0) OR coalesce(r.ips,0)<>coalesce(d.ips,0)''').fetchone()[0]
    assert mismatch==0
    checks.append('Per-key dashboard comparison: PASS')
    # Controlled fixtures exercise boundaries and multi-day distinct behavior;
    # actual logs need not happen to contain a request exactly at midnight.
    fixture=duckdb.connect(':memory:')
    try:
        fixture.execute('CREATE TABLE mapped(epoch DOUBLE,cliip VARCHAR,status INTEGER,video_key VARCHAR,series_id VARCHAR,is_teaser BOOLEAN)')
        fixture.executemany('INSERT INTO mapped VALUES (?,?,?,?,?,?)',[
            (lo-.001,'outside',200,'key','series',False),
            (lo,'repeat',200,'key','series',False),
            (hi-.001,'repeat',200,'key','series',False),
            (hi,'repeat',200,'key','series',False),
            (hi+3600,'new',200,'key','series',False),
        ])
        day1=fixture.execute(sql,[lo,hi,'episodes',False]).fetchone()
        day2=fixture.execute(sql,[hi,hi+86400,'episodes',False]).fetchone()
        both_days=fixture.execute(sql,[lo,hi+86400,'episodes',False]).fetchone()
        assert (day1[0],day1[1])==(1,2)
        assert (day2[0],day2[1])==(2,2)
        assert both_days[0]==2 and day1[0]+day2[0]==3
        checks.append('Synthetic exact-midnight inclusion/exclusion: PASS')
        checks.append('Synthetic multi-day distincts are not daily sums: PASS')
    finally:
        fixture.close()
    print(json.dumps({'status':'PASS','checks':checks},indent=2))
finally:
    con.close()
