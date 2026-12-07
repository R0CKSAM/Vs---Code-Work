"""Copy literal approved channel maps without importing or changing the shared ETL."""
import argparse
import ast
import datetime as dt
import hashlib
import json
from pathlib import Path

ROOT=Path(__file__).resolve().parents[1]
DEFAULT_SOURCE=Path(r'Z:\Vs - Code Work\ETL\src\profile\vglive_core.py')
NAMES={'HOST_MAP','HOST_CANDIDATE_MAP','PATH_MAP','SKIP_PATH_SEGMENTS'}


def extract(path):
    raw=path.read_bytes();tree=ast.parse(raw,filename=str(path));values={}
    for node in tree.body:
        if isinstance(node,ast.Assign):
            for target in node.targets:
                if isinstance(target,ast.Name) and target.id in NAMES:
                    values[target.id]=ast.literal_eval(node.value)
    if values.keys()!=NAMES:
        raise ValueError('The approved mapping constants are missing or changed.')
    return {'source_file':str(path),'source_sha256':hashlib.sha256(raw).hexdigest(),
            'synced_at_utc':dt.datetime.now(dt.timezone.utc).isoformat(),
            'host_map':values['HOST_MAP'],'path_map':values['PATH_MAP'],
            'host_candidate_map':[{'host':host,'candidate':candidate,'label':label}
                for (host,candidate),label in values['HOST_CANDIDATE_MAP'].items()],
            'skip_path_segments':sorted(values['SKIP_PATH_SEGMENTS'])}


if __name__=='__main__':
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--source',type=Path,default=DEFAULT_SOURCE)
    args=parser.parse_args();payload=extract(args.source)
    dest=ROOT/'channel_mapping.json'
    # Validate a complete new snapshot before replacing the previous one.
    import sys
    sys.path.insert(0,str(ROOT))
    from channels import ChannelMapper
    mapper=ChannelMapper(payload)
    staged=dest.with_suffix('.json.partial');staged.write_text(json.dumps(payload,indent=2),encoding='utf-8')
    staged.replace(dest)
    print(json.dumps({'saved':str(dest),**mapper.metadata()},indent=2))
