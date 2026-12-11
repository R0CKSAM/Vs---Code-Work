"""Read-only, today-scoped VOD performance with exact category-level IP counts."""
import pyarrow as pa
from metrics import filter_sql

# Verified against the exported Veto VOD request-path layout. Do not infer a key
# from arbitrary path component 4 (live segments can occupy that component).
PATH_KEY = r'^/?[0-9a-fA-F]{24}/20[0-9]{2}/(0[1-9]|1[0-2])/([A-Za-z0-9_-]{2,128})/'


def calculate_vod(con, start, end, filters, allowed, catalogue, search='', category='', sort='hours'):
    if sort not in ('hours', 'views', 'cliip', 'title'):
        raise ValueError('Choose watch hours, views, unique IPs or title.')
    if len(search) > 200 or len(category) > 200:
        raise ValueError('Shorten the title search or category.')
    clause, params = filter_sql(filters, allowed)
    schema = pa.schema([(x, pa.string()) for x in ('host', 'video_key', 'title', 'category')])
    con.register('vod_catalogue', pa.Table.from_pylist(catalogue, schema=schema))
    try:
        rows = con.execute(f'''
          WITH scoped AS MATERIALIZED (
            SELECT lower(reqHost) AS host,
              regexp_extract(reqPath, ?, 2) AS video_key,
              nullif(cliIP,'') AS ip, _ts,
              nullif(trim(content_title),'') AS raw_title,
              nullif(trim(category_name),'') AS raw_category,
              regexp_matches(lower(reqPath), '\\.ts$') AND try_cast(statusCode AS INTEGER) BETWEEN 200 AND 299 AS segment,
              regexp_matches(lower(reqPath), '\\.m3u8$') AS playlist,
              regexp_matches(lower(reqPath), '/(master|index|main|playlist)\\.m3u8$')
                AND try_cast(statusCode AS INTEGER) BETWEEN 200 AND 299 AS view
            FROM requests WHERE _ts>=? AND _ts<? {clause}
              AND (lower(content_type)='vod' OR regexp_matches(lower(reqHost),'(^|[.-])vod([.-]|$)'))),
          identities AS (
            SELECT host,video_key,
              arg_max(raw_title,_ts) FILTER (WHERE lower(coalesce(raw_title,'')) NOT IN ('','unknown','null','none','undefined','n/a','-')) AS log_title,
              arg_max(raw_category,_ts) FILTER (WHERE lower(coalesce(raw_category,'')) NOT IN ('','unknown','null','none','undefined','n/a','-')) AS log_category,
              count(DISTINCT raw_title) FILTER (WHERE lower(coalesce(raw_title,'')) NOT IN ('','unknown','null','none','undefined','n/a','-')) AS title_variants
            FROM scoped GROUP BY host,video_key),
          tagged AS MATERIALIZED (
            SELECT s.*,coalesce(nullif(c.title,''),i.log_title,'Unknown title') AS title,
              coalesce(nullif(c.category,''),i.log_category,'Unknown category') AS category,
              CASE WHEN c.title IS NOT NULL THEN 'CMS / imported catalogue'
                   WHEN i.log_title IS NOT NULL THEN 'Log title' ELSE 'Unmapped' END AS title_source,
              CASE WHEN nullif(c.category,'') IS NOT NULL THEN 'Imported catalogue'
                   WHEN i.log_category IS NOT NULL THEN 'Log category' ELSE 'Unmapped' END AS category_source,
              i.title_variants,i.log_title,i.log_category
            FROM scoped s JOIN identities i USING(host,video_key)
            LEFT JOIN vod_catalogue c USING(host,video_key)),
          selected AS MATERIALIZED (
            SELECT * FROM tagged WHERE (?='' OR contains(lower(title||' '||video_key),lower(?)))
              AND (?='' OR category=?))
          SELECT host,video_key,title,category,title_source,category_source,title_variants,
            count(*) FILTER (WHERE view) AS views,count(DISTINCT ip) AS cliip,
            count(*) FILTER (WHERE segment) AS segments,count(*) AS requests,
            count(*) FILTER (WHERE playlist AND NOT view) AS other_playlists,
            count(*) FILTER (WHERE video_key='') AS unresolved_requests,
            count(*) FILTER (WHERE segment AND title_source='Unmapped') AS untitled_segments,
            count(*) FILTER (WHERE segment AND category_source='Unmapped') AS uncategorized_segments,
            count(*) FILTER (WHERE segment AND log_title IS NULL) AS untitled_before,
            count(*) FILTER (WHERE segment AND log_category IS NULL) AS uncategorized_before,
            grouping(host) AS summary,grouping(category) AS grand
          FROM selected GROUP BY GROUPING SETS
            ((host,video_key,title,category,title_source,category_source,title_variants),(category),())
        ''', [PATH_KEY, start, end, *params, search, search, category, category]).fetchall()
    finally:
        con.unregister('vod_catalogue')
    content, categories, total = [], [], None
    for host, key, title, cat, source, catsource, variants, views, ips, segments, requests, other, unresolved, untitled, uncategorized, untitled_before, uncategorized_before, summary, grand in rows:
        metric = dict(views=views, cliip=ips, hours=round(segments * 6 / 3600, 4),
                      segments=segments, requests=requests, other_playlist_requests=other,
                      unresolved_requests=unresolved,
                      untitled_hours=round(untitled*6/3600,4),uncategorized_hours=round(uncategorized*6/3600,4),
                      title_hours_coverage_pct=round((segments-untitled)*100/segments,2) if segments else None,
                      category_hours_coverage_pct=round((segments-uncategorized)*100/segments,2) if segments else None,
                      log_only_title_hours_coverage_pct=round((segments-untitled_before)*100/segments,2) if segments else None,
                      log_only_category_hours_coverage_pct=round((segments-uncategorized_before)*100/segments,2) if segments else None)
        if grand:
            total = metric
        elif summary:
            categories.append(dict(category=cat, **metric))
        else:
            content.append(dict(host=host, video_key=key, title=title, category=cat, title_source=source,
                                category_source=catsource, title_variants=variants, **metric))
    content.sort(key=(lambda r: r['title'].casefold()) if sort == 'title' else (lambda r: (-r[sort], r['host'], r['video_key'])))
    categories.sort(key=lambda r: (-r['hours'], r['category']))
    for cat in categories:
        cat['videos'] = sum(1 for r in content if r['category'] == cat['category'] and r['video_key'])
    return {'content': content[:500], 'categories': categories, 'total': total,
            'videos': sum(bool(r['video_key']) for r in content), 'matched_rows': len(content),
            'truncated': len(content) > 500, 'from_ts': start, 'to_ts_exclusive': end,
            'scope': 'Selected IST time range; main filters apply. Catalogue persists independently of request retention.',
            'definitions': 'Views = successful master/index/main/playlist.m3u8 requests, not confirmed starts. '
                'Watch hours = successful TS requests x 6 seconds; actual segment duration is not yet verified. '
                'Retries and partial/ABR transfers can inflate estimates. Unique IPs are not verified people and are not additive. '
                'Unrecognized VOD paths remain unresolved; never treat them as one known video.'}
