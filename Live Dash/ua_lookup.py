"""Local ETL reference adapter. Never opens a network file or calls a decoder API."""
import hashlib
import json
from pathlib import Path
import re
from urllib.parse import unquote_plus

DEFAULT_PATH=Path(__file__).resolve().parent/'data'/'reference'/'ua_lookup.parquet'


def normalize_ua(value):
    # Keep identical to ETL decode_distinct_ua_lookup.normalize_ua / ua_hash.
    text=str(value or '').strip()
    for _ in range(5):
        decoded=unquote_plus(text).strip()
        if decoded==text:break
        text=decoded
    return re.sub(r'\s+',' ',text).strip()


def clean(value):
    text=str(value or '').strip()
    return '' if text.casefold() in {'','unknown','unknown / na','none','null','nan','n/a','other','others','-'} else text


def hints(record):
    """Use explicit brand/model and OS; avoid the ETL's inconsistent device_type."""
    if record.get('decode_status') not in {'decoded_local','decoded_api'} or record.get('confidence') not in {'medium','high'}:
        return '',''
    brand=clean(record.get('brand'));model=clean(record.get('model'))
    # A brand alone is useful, but does not establish a TV/phone/desktop identity.
    platform=brand or model
    os=clean(record.get('os_name'))
    os={'mac':'macOS','mac os x':'macOS','macos':'macOS','gnu/linux':'Linux','linux':'Linux',
        'fire os':'FireOS','fireos':'FireOS','webos':'webOS'}.get(os.casefold(),os)
    return platform,os


class LocalUALookup:
    def __init__(self,path=DEFAULT_PATH):
        self.rows={};self.metadata={};self.warning=''
        try:
            import pyarrow.parquet as pq
            table=pq.read_table(path,columns=['ua_hash','platform_hint','os_hint'])
            metadata=(table.schema.metadata or {}).get(b'live_dash_ua_reference')
            self.metadata=json.loads(metadata) if metadata else {}
            for key,platform,os in zip(*(table[name].to_pylist() for name in ['ua_hash','platform_hint','os_hint'])):
                if not re.fullmatch('[0-9a-f]{64}',str(key)) or key in self.rows:
                    raise ValueError('Invalid or duplicate UA hash')
                self.rows[key]=(str(platform or ''),str(os or ''))
        except (OSError,ValueError,ImportError,KeyError,TypeError):
            self.rows={};self.metadata={}
            self.warning='Local ETL lookup unavailable; Grafana UA rules are being used. Run tools/sync_ua_lookup.py and restart Live Dash.'

    def find(self,raw):
        value=normalize_ua(raw)
        key=hashlib.sha256(value.encode('utf-8',errors='replace')).hexdigest()
        return self.rows.get(key)
