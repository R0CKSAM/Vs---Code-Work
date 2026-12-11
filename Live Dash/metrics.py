"""Testable Grafana KPI definitions, calculated with exact local distinct counts."""
import datetime as dt
import math
import re
from urllib.parse import parse_qs, unquote
from zoneinfo import ZoneInfo
from channels import DERIVED_FIELDS,current_mapper

IST = ZoneInfo('Asia/Kolkata')
PARAMS = {
    'device_id': 'device_id', 'session_id': 'session_id',
    'channel_name': 'channel_name', 'channel': 'channel',
    'content_title': 'content_title', 'content_type': 'content_type',
    'category_name': 'category_name', 'app_platform': 'platform', 'app_device': 'device',
}
RAW_FIELDS = '''UA accLang arlid asn billingRegion breadcrumbs bytes cacheStatus cacheable city cliIP
cmcd contentProtectionInfo cookie country cp customField deliveryFormat deliveryPolicyId
deliveryPolicyReqStatus deliveryType dnsLookupTimeMSec downloadInitiated downloadTime
downloadsCompleted edgeAttempts edgeIP edgeIPBinding errorCode ewExecutionInfo ewUsageInfo
fileSizeBucket lastByte maxAgeSec mediaEncryption objSize overheadBytes prefetchMidgressHits
proto queryStr range referer reqEndTimeMSec reqHost reqId reqMethod reqPath reqPort reqTimeSec
rspContentLen rspContentType securityRules serverCountry startupError state statusCode streamId
throughput timeToFirstByte tlsEarlyData tlsOverheadTimeMSec tlsVersion totalBytes transferTimeMSec
turnAroundTimeMSec uncompressedSize version xForwardedFor'''.split()
EXTRA_FIELDS = [*PARAMS, 'URL', 'stream_path', *DERIVED_FIELDS]
MASTER_NAMES = ['main.m3u8', 'satsangmaster.m3u8', 'sanskarmaster.m3u8',
                'index.m3u8', 'shubhmaster.m3u8', 'playlist.m3u8', 'master.m3u8']
KPI_KEYS = ['devices', 'sessions', 'ips', 'new_devices', 'returning_devices',
            'ip_ua_sessions', 'views', 'hours', 'avg_minutes']


def bounds(now=None):
    moment = dt.datetime.fromtimestamp(now, IST) if now is not None else dt.datetime.now(IST)
    start = moment.replace(hour=0, minute=0, second=0, microsecond=0)
    return moment.date().isoformat(), start.timestamp(), (start + dt.timedelta(days=1)).timestamp()


def retention_bounds(days=7, now=None):
    """IST calendar-day retention, including the current day."""
    if isinstance(days, bool) or not isinstance(days, int) or not 1 <= days <= 31:
        raise ValueError('Retention must be between 1 and 31 calendar days.')
    day, start, end = bounds(now)
    return day, start - (days - 1) * 86400, end


def quote(name):
    return '"' + name.replace('"', '""') + '"'


def normalize(record):
    try:
        stamp = float(record.get('reqTimeSec', ''))
        if stamp > 10_000_000_000:
            stamp /= 1000
        if not math.isfinite(stamp) or stamp < 0:
            return None
    except (ValueError, TypeError, OverflowError):
        return None
    row = {k: ('' if v is None else str(v)) for k, v in record.items()
           if re.fullmatch(r'[A-Za-z][A-Za-z0-9_]{0,79}', k)}
    raw = str(record.get('queryStr') or '')
    if '=' not in raw and '%3d' in raw.casefold():
        raw = unquote(raw)
    query = {k.casefold(): v[0] for k, v in parse_qs(raw.lstrip('?'), keep_blank_values=True).items()}
    for field, param in PARAMS.items():
        value = str(record.get(field) or query.get(param, '')).strip()
        row[field] = '' if value.casefold() in {'null', 'none', 'unknown', '-'} else value
    row['URL'] = str(record.get('URL') or (str(record.get('reqHost') or '') +
                    str(record.get('reqPath') or '') + ('?' + raw if raw else '')))
    parts = [s for s in str(record.get('reqPath') or '').split('/') if s]
    candidate = re.search(r'vglive-sk-\d+', str(record.get('reqPath') or ''))
    row['stream_path'] = candidate[0] if candidate else next(
        (s for s in parts[:-1] if s.casefold() not in {'v1', 'live', 'stream', 'hls', 'nntv', 'out'}), '')
    row.update(current_mapper().tags(row.get('reqHost',''),row.get('reqPath','')))
    row['_ts'] = stamp
    return row


def filter_sql(filters, allowed):
    if not isinstance(filters, list) or len(filters) > 20:
        raise ValueError('Use up to 20 filters.')
    clauses, values = [], []
    for item in filters:
        if not isinstance(item, dict) or item.get('field') not in allowed:
            raise ValueError('Choose an available field.')
        field = quote(item['field'])
        op, value = item.get('op', '='), str(item.get('value', ''))
        if len(value) > 2048:
            raise ValueError('Filter value is too long.')
        if op in ('=', '!='):
            clauses.append(f'coalesce({field}, \'\') {op} ?')
            values.append(value)
        elif op == 'contains':
            clauses.append(f'contains(lower(coalesce({field}, \'\')), lower(?))')
            values.append(value)
        elif op in ('>', '>=', '<', '<='):
            try:
                number = float(value)
                if not math.isfinite(number):
                    raise ValueError()
            except ValueError:
                raise ValueError('Enter a finite number for a numeric filter.') from None
            clauses.append(f'try_cast({field} AS DOUBLE) {op} ?')
            values.append(number)
        elif op in ('is empty', 'is not empty'):
            clauses.append(f'coalesce({field}, \'\') {"=" if op == "is empty" else "!="} \'\'')
        else:
            raise ValueError('Unsupported filter operator.')
    return (' AND ' + ' AND '.join(clauses) if clauses else ''), values


def calculate(con, start, now, filters, allowed):
    condition, params = filter_sql(filters, allowed)
    master = ' OR '.join('contains("URL", ?)' for _ in MASTER_NAMES)
    sql = f'''WITH scoped AS MATERIALIZED (
      SELECT *, nullif(device_id, '') AS dev, nullif(session_id, '') AS sess,
        nullif(cliIP, '') AS ip,
        (ends_with(reqPath, '.ts') AND regexp_matches(reqPath, '[-_][0-9]+\\.ts$')) AS segment,
        (ends_with(reqPath, '.ts') AND try_cast(statusCode AS INTEGER) IN (200,206)
         AND regexp_matches(reqPath, '[-_][0-9]+\\.ts$')) AS eligible,
        ({master}) AS master
      FROM requests WHERE _ts >= ? AND _ts < ? {condition}
    ), ids AS (
      SELECT dev, count(DISTINCT sess) AS n FROM scoped WHERE dev IS NOT NULL GROUP BY dev
    ) SELECT
      count(DISTINCT dev), count(DISTINCT sess), count(DISTINCT ip),
      (SELECT count(*) FROM ids WHERE n = 1),
      (SELECT count(*) FROM ids WHERE n > 1),
      count(DISTINCT (cliIP, UA)) FILTER (WHERE ip IS NOT NULL),
      count(*) FILTER (WHERE master),
      round(count(*) FILTER (WHERE eligible)*6/3600.0, 2),
      round(count(*) FILTER (WHERE eligible AND coalesce(channel_name,'') != '')*6/60.0 /
        nullif(count(DISTINCT ip) FILTER (WHERE eligible AND coalesce(channel_name,'') != ''),0),2),
      count(*), max(_ts), count(*) FILTER (WHERE dev IS NOT NULL),
      count(*) FILTER (WHERE eligible),
      count(*) FILTER (WHERE eligible AND coalesce(channel_name,'') != ''),
      count(*) FILTER (WHERE coalesce(mapped_channel,'Other') != 'Other'),
      count(*) FILTER (WHERE coalesce(mapped_channel,'Other') = 'Other'),
      round(count(*) FILTER (WHERE segment)*6/3600.0, 2),
      count(*) FILTER (WHERE segment)
      FROM scoped'''
    row = con.execute(sql, [*MASTER_NAMES, start, now, *params]).fetchone()
    return {**dict(zip(KPI_KEYS, row[:9])), 'matched_requests': row[9],
            'latest_request': row[10], 'requests_with_device_id': row[11],
            'eligible_segments': row[12], 'segments_with_channel_name': row[13],
            'mapped_channel_requests': row[14], 'unmapped_channel_requests': row[15],
            'hours_200_206':row[7], 'hours_all_http':row[16], 'eligible_segments_all_http':row[17]}


def calculate_series(con, start, end, filters, allowed, interval=60):
    if interval not in (60, 300, 900, 3600):
        raise ValueError('Choose a 1, 5, 15 or 60 minute interval.')
    condition, params = filter_sql(filters, allowed)
    offset = 19800  # Align hour buckets to IST rather than UTC's half-hour offset.
    rows = con.execute(f'''SELECT cast(floor((_ts + ?) / ?) * ? - ? AS BIGINT) AS bucket,
        count(DISTINCT nullif(cliIP,'')) AS users, count(*) AS requests
        FROM requests WHERE _ts >= ? AND _ts < ? {condition}
        GROUP BY bucket ORDER BY bucket''',
        [offset, interval, interval, offset, start, end, *params]).fetchall()
    lookup = {int(bucket):(int(users),int(requests)) for bucket, users, requests in rows}
    first = int((start+offset) // interval) * interval-offset
    points = []
    for bucket in range(first, int(math.ceil((end+offset) / interval))*interval-offset, interval):
        users, requests = lookup.get(bucket, (None,0))
        points.append({'time':bucket,'users':users,'requests':requests,
                       'partial':bucket < start or bucket+interval > end})
    values = [p for p in points if p['users'] is not None]
    peak = max(values, key=lambda p:p['users']) if values else None
    return {'points':points,'interval_seconds':interval,'from_ts':start,'to_ts_exclusive':end,
            'peak':peak,'definition':'Exact distinct non-empty client IPs per interval. Not additive across intervals.'}


def calculate_channel_series(con,start,end,filters,allowed,interval=60,group_field='mapped_channel'):
    if interval not in (60,300,900,3600):
        raise ValueError('Choose a 1, 5, 15 or 60 minute interval.')
    if group_field not in ('mapped_channel','channel_name'):
        raise ValueError('Choose approved channel labels or app channel names.')
    condition,params=filter_sql(filters,allowed)
    group=quote(group_field)
    label=f"coalesce(nullif({group},''),'Other')" if group_field=='mapped_channel' else f"nullif({group},'')"
    rows=con.execute(f'''WITH scoped AS MATERIALIZED (
        SELECT cast(floor((_ts+19800)/?)*?-19800 AS BIGINT) AS bucket,
            {label} AS channel_label,nullif(cliIP,'') AS ip,
            (ends_with(reqPath,'.ts') AND try_cast(statusCode AS INTEGER) IN (200,206)
             AND regexp_matches(reqPath,'[-_][0-9]+\\.ts$')) AS eligible
        FROM requests WHERE _ts>=? AND _ts<? {condition}
      ) SELECT bucket,channel_label,count(DISTINCT ip),count(*) FILTER (WHERE eligible),count(*),
          grouping(bucket) AS is_total,grouping(channel_label) AS is_grand
      FROM scoped GROUP BY GROUPING SETS ((bucket,channel_label),(channel_label),())''',
      [interval,interval,start,end,*params]).fetchall()
    channels={};scope_requests=scope_users=scope_segments=unlabeled=0
    for bucket,label,users,segments,requests,total,grand in rows:
        if grand:
            scope_requests=requests;scope_users=users;scope_segments=segments
            continue
        if label is None:
            if total:unlabeled=requests
            continue
        item=channels.setdefault(label,{'name':label,'points':[],'total_users':0,
                                        'total_minutes':0,'requests':0,'summed_interval_users':0})
        if total:
            item.update(total_users=users,total_minutes=round(segments/10,3),requests=requests)
        else:
            item['points'].append([int(bucket),users,round(segments/10,3),requests])
            item['summed_interval_users']+=users
    result=sorted(channels.values(),key=lambda item:(-item['requests'],item['name']))
    for item in result:item['points'].sort(key=lambda p:p[0])
    return {'channels':result,'interval_seconds':interval,'from_ts':start,'to_ts_exclusive':end,
            'group_field':group_field,'scope_requests':scope_requests,'scope_users':scope_users,
            'scope_playtime_minutes':round(scope_segments/10,3),'included_requests':scope_requests-unlabeled,
            'excluded_missing_channel_requests':unlabeled,
            'users_definition':'Exact distinct non-empty IPs per channel and interval; legend uniques span the selected range.',
            'playtime_definition':'Numbered .ts requests with status 200/206, estimated at six seconds per request; values in minutes.'}
