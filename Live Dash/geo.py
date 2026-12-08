"""GEO distribution definitions matching the saved Grafana status/state conditions."""
from metrics import filter_sql


def calculate_geo(con,start,end,filters,allowed,level='state'):
    if level not in ('country','state','city'):
        raise ValueError('Choose country, state or city.')
    clause,params=filter_sql(filters,allowed)
    import pyarrow as pa
    from urllib.parse import unquote
    # Decode a small distinct-location lookup, not a scalar URL function on every
    # request. This also preserves exact IP deduplication across encoded variants.
    def clean(value):
        text=unquote(str(value or '')).strip()
        return '' if text.lower() in {'','-','null','none','unknown','(null)','n/a','nan'} else text
    raw=con.execute(f'SELECT DISTINCT country,state,city FROM requests WHERE _ts>=? AND _ts<? {clause}',[start,end,*params]).fetchall()
    dimensions=[{'raw_country':c,'raw_state':s,'raw_city':t,'geo_country':clean(c),'geo_state':clean(s),'geo_city':clean(t)} for c,s,t in raw]
    schema=pa.schema([(name,pa.string()) for name in ['raw_country','raw_state','raw_city','geo_country','geo_state','geo_city']])
    con.register('_geo_dimensions',pa.Table.from_pylist(dimensions,schema=schema))
    query=f'''WITH base AS MATERIALIZED (
        SELECT country AS raw_country,state AS raw_state,city AS raw_city,
          nullif(cliIP,'') AS ip,try_cast(statusCode AS INTEGER) IN (200,206) AS success,
          (ends_with(reqPath,'.ts') AND try_cast(statusCode AS INTEGER) IN (200,206)
           AND regexp_matches(reqPath,'[-_][0-9]+\\.ts$')) AS eligible,
          coalesce(state,'')!='' AS reported_state
        FROM requests WHERE _ts>=? AND _ts<? {clause}
      ), scoped AS MATERIALIZED (
        SELECT d.geo_country AS country,{"d.geo_state" if level!='country' else "''"} AS state,
          {"d.geo_city" if level=='city' else "''"} AS city,b.ip,b.success,b.eligible,b.reported_state,
          d.geo_country='' AS missing_country,d.geo_state='' AS missing_state,d.geo_city='' AS missing_city
        FROM base b JOIN _geo_dimensions d
          ON b.raw_country IS NOT DISTINCT FROM d.raw_country
          AND b.raw_state IS NOT DISTINCT FROM d.raw_state
          AND b.raw_city IS NOT DISTINCT FROM d.raw_city
      ) SELECT country,state,city,
          count(DISTINCT ip) FILTER (WHERE success) AS unique_ips,
          count(*) FILTER (WHERE eligible AND reported_state) AS play_segments,
          count(*) FILTER (WHERE success) AS successful_requests,count(*) AS requests,
          count(*) FILTER (WHERE eligible AND NOT reported_state) AS excluded_segments,
          count(*) FILTER (WHERE success AND missing_country),
          count(*) FILTER (WHERE success AND missing_state),
          count(*) FILTER (WHERE success AND missing_city),grouping(country) AS is_total
        FROM scoped GROUP BY GROUPING SETS ((country,state,city),())'''
    try:
        records=con.execute(query,[start,end,*params]).fetchall()
    finally:
        con.unregister('_geo_dimensions')
    locations=[];totals={}
    for c,s,t,ips,segments,success,requests,excluded,mc,ms,mt,is_total in records:
        if is_total:
            totals={'unique_ips':ips,'playtime_minutes':round(segments/10,3),
                    'successful_requests':success,'scope_requests':requests,
                    'excluded_missing_state_minutes':round(excluded/10,3),
                    'missing_geo_requests':{'country':mc,'state':ms,'city':mt}}
        elif requests:
            name=c or 'Unknown country'
            if level=='state':name=(s or 'State not reported')+' · '+name
            if level=='city':name=(t or 'City not reported')+' · '+(s or 'State not reported')+' · '+name
            locations.append({'country':c,'state':s,'city':t,'name':name,'unique_ips':ips,
                              'playtime_minutes':round(segments/10,3),'successful_requests':success,'requests':requests})
    locations.sort(key=lambda row:(-row['playtime_minutes'],-row['unique_ips'],row['name']))
    return {'locations':locations,'totals':totals,'level':level,'from_ts':start,'to_ts_exclusive':end,
            'playtime_definition':'Six seconds per eligible numbered TS request with HTTP 200/206 and a non-empty raw state; displayed in minutes.',
            'users_definition':'Exact distinct client IPs on HTTP 200/206 requests; an IP may occur in several locations.'}
