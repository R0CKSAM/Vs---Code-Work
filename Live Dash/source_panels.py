"""Local equivalents for the Grafana source panels, captured 9 December 2026."""
from metrics import MASTER_NAMES,filter_sql


def calculate_source_panels(con,start,end,filters,allowed):
    clause,params=filter_sql(filters,allowed)
    master=' OR '.join('contains("URL", ?)' for _ in MASTER_NAMES)
    rows=con.execute(f'''WITH scoped AS MATERIALIZED (
        SELECT cast(floor(_ts/60)*60 AS BIGINT) AS bucket,
          nullif(device_id,'') AS device,nullif(session_id,'') AS session,
          nullif(cliIP,'') AS ip,UA,channel_name,
          ({master}) AS master,
          ends_with(reqPath,'.ts') AND try_cast(statusCode AS INTEGER) IN (200,206) AS video,
          (video AND regexp_matches(reqPath,'[-_][0-9]+\\.ts$')) AS segment,
          coalesce(try_cast(bytes AS DOUBLE),0) AS response_bytes
        FROM requests WHERE _ts>=? AND _ts<? {clause}
      ) SELECT bucket,count(DISTINCT device),count(DISTINCT session),count(DISTINCT ip),
        count(DISTINCT (ip,UA)) FILTER (WHERE ip IS NOT NULL),
        count(*) FILTER (WHERE master),count(*),count(*) FILTER (WHERE segment),
        coalesce(sum(response_bytes) FILTER (WHERE video),0),
        count(*) FILTER (WHERE segment AND coalesce(channel_name,'')!=''),
        count(DISTINCT ip) FILTER (WHERE segment AND coalesce(channel_name,'')!=''),
        grouping(bucket) AS is_total
      FROM scoped GROUP BY GROUPING SETS ((bucket),())''',
      [*MASTER_NAMES,start,end,*params]).fetchall()
    minute=[];totals=None
    for row in rows:
        if row[-1]:totals=row;continue
        bucket,devices,sessions,ips,ipua,views,requests,segments,bandwidth,channel_segments,channel_ips,_=row
        minute.append([int(bucket),devices,sessions,views,ips,ipua,requests,round(segments/10,3)])
    minute.sort()
    # Grafana ranks the *present* minute rows in each five-minute bucket and
    # returns only rank five. Its timestamp is shifted forward by one minute.
    groups={}
    for point in minute:groups.setdefault(point[0]//300*300,[]).append(point)
    five=[]
    for points in groups.values():
        if len(points)==5:
            five.append([points[-1][0]+60,*[sum(p[i] for p in points) for i in range(1,8)]])
    t=totals
    summary={'hours':round(t[7]/600,2),'avg_minutes':round(t[9]/10/t[10],2) if t[10] else None,
             'segments':t[7],'bandwidth_bytes':t[8],'requests':t[6]}
    # Panel 27 counts all successful manifests, with both channel/title present;
    # this is distinct from the narrower master-manifest KPI pattern.
    content=con.execute(f'''SELECT content_title,count(DISTINCT nullif(cliIP,'')),
        count(DISTINCT nullif(device_id,'')),count(DISTINCT nullif(session_id,'')),count(*)
      FROM requests WHERE _ts>=? AND _ts<? {clause}
        AND ends_with(reqPath,'.m3u8') AND try_cast(statusCode AS INTEGER) IN (200,206)
        AND coalesce(channel_name,'')!='' AND coalesce(content_title,'')!=''
      GROUP BY content_title ORDER BY count(*) DESC,content_title LIMIT 5001''',[start,end,*params]).fetchall()
    return {'minute':minute,'five_minute':five,'columns':['time','devices','sessions','views','ips','ipua','requests','playtime_minutes'],
            'summary':summary,'content':[dict(zip(['title','ips','devices','sessions','views'],r)) for r in content[:5000]],
            'content_truncated':len(content)>5000,'from_ts':start,'to_ts_exclusive':end,
            'source_version':309,
            'definitions':{'five_minute':'Sum of five present minute results, timestamp shifted to the next minute; not a five-minute distinct count.',
                           'views_five_minute':'Source panel 70 counts all HTTP requests; source panel 3 filters master manifests.',
                           'bandwidth':'Successful .ts bytes, including unnumbered TS paths, matching source panel 15.'}}
