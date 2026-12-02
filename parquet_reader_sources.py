"""Local file input parsing for the existing reader; no data is modified."""
import gzip
import os
from pathlib import Path
import re

def parse_paths(text):
    paths=[]
    for line in str(text or '').strip().splitlines():
        line=line.strip()
        if not line:continue
        if line[0] in ('"', "'"):
            pattern=r'''(["'])(.*?)\1'''
            matches=list(re.finditer(pattern,line))
            if not matches or re.sub(pattern,'',line).strip(' ,\t'):
                raise ValueError('Use one path per line, or surround each complete path with quotes.')
            values=[m.group(2) for m in matches]
        else:values=[line]
        for value in values:
            value=os.path.expandvars(value.strip())
            if value:paths.append(Path(value).expanduser())
    return list(dict.fromkeys(paths))

def file_format(path):
    with path.open('rb') as f:header=f.read(4096)
    if header.startswith(b'PAR1'):return 'parquet'
    compressed=header.startswith(b'\x1f\x8b')
    if compressed:
        with gzip.open(path,'rb') as f:header=f.read(4096)
    header=header.lstrip(b'\xef\xbb\xbf \t\r\n')
    if header.startswith((b'{',b'[')):return 'json_gzip' if compressed else 'json'
    raise ValueError(f'Unsupported file format: {path.name}. Choose a Parquet or JSON/JSON-lines CDN log (plain or gzip). Renaming alone does not convert a file.')

def quote(value):return "'"+str(value).replace('\\','/').replace("'","''")+"'"

def source_sql(files):
    grouped={}
    for path in dict.fromkeys(Path(f) for f in files):
        if not path.is_file():raise ValueError(f'File not found or inaccessible: {path}')
        grouped.setdefault(file_format(path),[]).append(path)
    if not grouped:raise ValueError('No supported files selected.')
    selects=[]
    for kind,paths in grouped.items():
        value='['+','.join(quote(p) for p in paths)+']'
        if kind=='parquet':reader=f'read_parquet({value},union_by_name=true,hive_partitioning=false)'
        else:reader=f"read_json_auto({value},union_by_name=true,maximum_object_size=16777216"+(",compression='gzip'" if kind=='json_gzip' else '')+")"
        selects.append('SELECT * FROM '+reader)
    return ' UNION ALL BY NAME '.join(selects)
