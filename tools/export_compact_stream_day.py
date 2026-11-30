"""Create and fully verify a local projection of one STREAM master day."""
import argparse
import json
import time
from datetime import date, datetime, timezone
from pathlib import Path
import pyarrow.parquet as pq

COLUMNS=['reqTimeSec','cliIP','reqHost','UA','reqPath','queryStr','statusCode','bytes','country','state','city','asn']

def fingerprint(paths):
    return [dict(file=str(p),bytes=p.stat().st_size,mtime_ns=p.stat().st_mtime_ns) for p in paths]

def batches(files):
    for p in files:
        yield from pq.ParquetFile(p).iter_batches(batch_size=131072,columns=COLUMNS,use_threads=True)

def main():
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--date',type=date.fromisoformat,required=True)
    parser.add_argument('--out',type=Path,required=True)
    args=parser.parse_args()
    source=Path(r'Y:\Veto Logs Backup\DO NOT DELETE\source=stream')/f'year={args.date:%Y}'/f'month={args.date:%m}'/f'day={args.date:%d}'
    files=sorted(source.glob('*.parquet'))
    if not files:raise FileNotFoundError(source)
    original=fingerprint(files)
    expected=sum(pq.ParquetFile(p).metadata.num_rows for p in files)
    schema=pq.ParquetFile(files[0]).schema_arrow
    schema=__import__('pyarrow').schema([schema.field(c) for c in COLUMNS])
    for p in files:
        actual=pq.ParquetFile(p).schema_arrow
        assert all(actual.field(c)==schema.field(c) for c in COLUMNS),'Source types vary'
    args.out.mkdir(parents=True,exist_ok=True)
    target=args.out/f'stream_dashboard_detail_{args.date}.parquet'
    partial=target.with_suffix('.parquet.partial')
    if target.exists() or partial.exists():raise FileExistsError('Output/partial already exists; inspect before rerunning.')
    started=time.monotonic()
    def progress(phase,rows):
        info=dict(phase=phase,rows=rows,total_rows=expected,percent=round(rows*100/expected,2),elapsed_seconds=round(time.monotonic()-started,1))
        (args.out/'progress.json').write_text(json.dumps(info,indent=2))
        print(json.dumps(info),flush=True)
    progress('writing',0)
    written=0;last=0
    with pq.ParquetWriter(partial,schema,compression='zstd',compression_level=9,use_dictionary=True) as writer:
        for batch in batches(files):
            writer.write_batch(batch,row_group_size=131072);written+=len(batch)
            if written-last>=1000000:progress('writing',written);last=written
    assert written==expected
    progress('verifying_all_retained_values',0)
    # Compare every selected value, including nulls and original string spelling.
    # Source file boundaries and target row groups need not align.
    source_iter=iter(batches(files));output_iter=iter(pq.ParquetFile(partial).iter_batches(batch_size=131072))
    left=next(source_iter,None);right=next(output_iter,None);li=ri=verified=last=0
    while left is not None and right is not None:
        n=min(len(left)-li,len(right)-ri)
        if not left.slice(li,n).equals(right.slice(ri,n)):
            raise RuntimeError(f'Value mismatch near row {verified}; file was not published')
        verified+=n;li+=n;ri+=n
        if li==len(left):left=next(source_iter,None);li=0
        if ri==len(right):right=next(output_iter,None);ri=0
        if verified-last>=1000000:progress('verifying_all_retained_values',verified);last=verified
    assert left is None and right is None and verified==expected,'Row count mismatch'
    assert fingerprint(sorted(source.glob('*.parquet')))==original,'Source changed during export'
    partial.rename(target)
    source_bytes=sum(x['bytes'] for x in original)
    result=dict(created_at_utc=datetime.now(timezone.utc).isoformat(),date_ist=str(args.date),file=str(target),
                rows=written,columns=COLUMNS,source_files=original,source_bytes=source_bytes,
                output_bytes=target.stat().st_size,reduction_pct=round(100*(1-target.stat().st_size/source_bytes),2),
                compression='ZSTD level 9',all_selected_values_exactly_verified=True,
                source_snapshot_unchanged=True,elapsed_seconds=round(time.monotonic()-started,1),
                scope='All request rows and selected fields preserved. Other raw columns remain in the original shared master; they are not in this dashboard projection.')
    (args.out/'verification.json').write_text(json.dumps(result,indent=2))
    progress('complete',verified);print(json.dumps(result),flush=True)

if __name__=='__main__':main()
