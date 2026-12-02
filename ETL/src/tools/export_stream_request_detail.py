"""Export one STREAM archive partition to request-level Parquet."""

import argparse
import json
from datetime import date, datetime, timedelta
from tempfile import TemporaryDirectory
from uuid import uuid4

import duckdb
import pandas as pd

from export_stream_viewing_minutes import ARCHIVE, ETL, IST, register_device_labels


QUERY_FIELDS = {
    'device_id': 'device_id',
    'session_id': 'session_id',
    'channel_name': 'channel_name',
    'channel': 'channel',
    'content_title': 'content_title',
    'content_type': 'content_type',
    'category_name': 'category_name',
    'app_platform': 'platform',
    'app_device': 'device',
}


def export(day: date, threads: int) -> None:
    archive = ARCHIVE / 'source=stream' / f'year={day:%Y}' / f'month={day:%m}' / f'day={day:%d}'
    files = sorted(str(path) for path in archive.glob('part_*.parquet'))
    if not files:
        raise FileNotFoundError(f'No STREAM Parquet files in {archive}')

    output = ARCHIVE / 'source=Try' / 'request_detail'
    output.mkdir(exist_ok=True)
    final = output / f'stream_request_detail_{day}.parquet'
    if final.exists():
        raise FileExistsError(final)
    staged = output / f'.{final.stem}_{uuid4().hex}.partial'
    cache = json.loads((ETL / 'data/asn/ip2location_asn_cache.json').read_text(encoding='utf-8-sig'))
    asns = pd.DataFrame(
        [(str(key), entry.get('as_name')) for key, entry in cache.items() if entry.get('status') == 'ok'],
        columns=['asn_key', 'isp'],
    )
    fields = ',\n'.join(
        f"decode_param(regexp_extract(s.queryStr, '(?i)(?:^|[?&]){parameter}=([^&]*)', 1)) AS {alias}"
        for alias, parameter in QUERY_FIELDS.items()
    )

    try:
        with TemporaryDirectory(prefix='stream_detail_') as scratch, duckdb.connect(
            config={'threads': threads, 'memory_limit': '4GB', 'temp_directory': scratch}
        ) as con:
            source = con.read_parquet(files, hive_partitioning=False)
            source.create_view('source_requests')
            con.execute('CREATE TEMP VIEW ua_values AS SELECT UA AS raw_ua FROM source_requests')
            con.execute(r"""
                CREATE TEMP MACRO decode_param(value) AS
                nullif(trim(coalesce(try(url_decode(replace(value, '+', ' '))), value)), '')
            """)
            con.register('asn_lookup', asns)
            print(f'{day}: decoding user agents from {len(files)} source files', flush=True)
            register_device_labels(con, 'ua_values')
            expected = con.execute('SELECT count(*) FROM source_requests').fetchone()[0]
            print(f'{day}: writing {expected:,} requests to Parquet', flush=True)
            written = con.execute(f"""
                COPY (
                    SELECT s.*,
                        timezone('Asia/Kolkata', try(to_timestamp(try_cast(s.reqTimeSec AS DOUBLE)))) AS request_ist,
                        {fields},
                        d.OS AS decoded_os, d.Platform AS decoded_platform, a.isp
                    FROM source_requests s
                    LEFT JOIN device_labels d ON s.UA IS NOT DISTINCT FROM d.raw_ua
                    LEFT JOIN asn_lookup a ON regexp_replace(upper(trim(s.asn)), '^AS', '') = a.asn_key
                ) TO ? (FORMAT PARQUET, COMPRESSION ZSTD)
            """, [str(staged)]).fetchone()[0]
            if written != expected:
                raise RuntimeError(f'Expected {expected:,} requests, wrote {written:,}')
            verified = con.read_parquet(str(staged)).count('*').fetchone()[0]
            if verified != expected:
                raise RuntimeError(f'Expected {expected:,} saved requests, read {verified:,}')
        staged.rename(final)
        print(f'Published {final} ({written:,} requests, {final.stat().st_size / 2**30:.2f} GiB)', flush=True)
    finally:
        staged.unlink(missing_ok=True)


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--date', type=date.fromisoformat, default=datetime.now(IST).date()-timedelta(days=1))
    parser.add_argument('--threads', type=int, choices=range(1, 7), default=2)
    args = parser.parse_args()
    export(args.date, args.threads)
