"""Read-only S3 connection; credentials stay in the existing rclone configuration."""
import configparser
import datetime as dt
import os
import re
from pathlib import Path

import boto3
from botocore.config import Config


def connect(remote, workers=8):
    section, separator, location = remote.partition(':')
    if not separator or not section or not location:
        raise ValueError('Remote must look like remote:bucket/prefix')
    bucket, _, prefix = location.partition('/')
    root = Path(os.environ.get('APPDATA', str(Path.home() / '.config')))
    path = Path(os.environ.get('RCLONE_CONFIG', str(root / 'rclone' / 'rclone.conf')))
    parser = configparser.RawConfigParser()
    parser.read(path, encoding='utf-8-sig')
    if not parser.has_section(section) or parser[section].get('type') != 's3':
        raise ValueError('The configured S3 remote was not found in rclone.conf')
    values = parser[section]
    endpoint = values.get('endpoint', '').strip()
    if endpoint and '://' not in endpoint:
        endpoint = 'https://' + endpoint
    client = boto3.client(
        's3', endpoint_url=endpoint or None,
        region_name=values.get('region') or None,
        aws_access_key_id=values.get('access_key_id') or None,
        aws_secret_access_key=values.get('secret_access_key') or None,
        config=Config(connect_timeout=10, read_timeout=30,
                      retries={'max_attempts': 2, 'mode': 'standard'},
                      max_pool_connections=max(12, workers + 4)),
    )
    return client, bucket, prefix.strip('/')


def partitions(day_start, now, prefix):
    """Both UTC folders intersecting today's IST range, including the year boundary."""
    start = dt.datetime.fromtimestamp(day_start, dt.timezone.utc).date()
    end = dt.datetime.fromtimestamp(now, dt.timezone.utc).date()
    days = [start + dt.timedelta(days=n) for n in range((end - start).days + 1)]
    return [(f'{prefix}/{day:%m/%d}/ak-{digit}', day)
            for day in reversed(days) for digit in '0123456789']


def object_stamp(key, fallback):
    match = re.search(r'ak-\d+-(\d{10})-', key)
    return int(match[1]) if match else fallback
