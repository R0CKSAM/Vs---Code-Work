"""Read approved constants and bounded alias loops without importing shared ETL."""
import argparse
import ast
import datetime as dt
import hashlib
import json
from pathlib import Path

ROOT=Path(__file__).resolve().parents[1]
DEFAULT_SOURCE=Path(r'Z:\Vs - Code Work\ETL\src\profile\vglive_core.py')
NAMES={'HOST_MAP','HOST_CANDIDATE_MAP','PATH_MAP','SKIP_PATH_SEGMENTS'}

def expand_aliases(loop, pairs):
    """Interpret only the tuple loops and string formatting used by VG Live."""
    env={}
    def value(node):
        if isinstance(node,ast.Constant) and type(node.value) in (str,int):
            return node.value
        if isinstance(node,ast.Name):
            return env[node.id]
        if isinstance(node,ast.Tuple):
            return tuple(value(x) for x in node.elts)
        if isinstance(node,ast.JoinedStr):
            return ''.join(value(x) for x in node.values)
        if isinstance(node,ast.FormattedValue) and node.conversion==-1:
            spec=value(node.format_spec) if node.format_spec else ''
            if spec in ('','02d'):
                return format(value(node.value),spec)
        if isinstance(node,ast.Call) and not node.keywords:
            if isinstance(node.func,ast.Name) and node.func.id=='range':
                return range(*(value(x) for x in node.args))
            if isinstance(node.func,ast.Attribute) and not node.args:
                if node.func.attr=='upper':return value(node.func.value).upper()
                if node.func.attr=='lower':return value(node.func.value).lower()
        raise ValueError(f'Unsupported mapping expression on line {node.lineno}')

    budget=20000
    def visit(node):
        nonlocal budget
        budget-=1
        if budget<0:raise ValueError('Mapping expansion too large')
        if isinstance(node,ast.For) and isinstance(node.target,ast.Name) and not node.orelse:
            items=value(node.iter)
            if isinstance(items,(tuple,range)) and node.body:
                for item in items:
                    env[node.target.id]=item
                    for child in node.body:visit(child)
                return
        if isinstance(node,ast.Assign) and len(node.targets)==1:
            target=node.targets[0]
            if isinstance(target,ast.Subscript) and isinstance(target.value,ast.Name) and target.value.id=='HOST_CANDIDATE_MAP':
                key,label=value(target.slice),value(node.value)
                if key in pairs and pairs[key]!=label:raise ValueError(f'Conflicting mapping for {key}')
                pairs[key]=label
                return
        raise ValueError(f'Unsupported mapping statement on line {node.lineno}')
    visit(loop)


def extract(path):
    raw=path.read_bytes();tree=ast.parse(raw,filename=str(path));values={}
    for node in tree.body:
        if isinstance(node,ast.For) and any(isinstance(x,ast.Name) and x.id=='HOST_CANDIDATE_MAP' for x in ast.walk(node)):
            expand_aliases(node,values['HOST_CANDIDATE_MAP'])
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
