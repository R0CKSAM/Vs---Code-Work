"""Read-only rclone object-size inventory and two-row Excel comparison."""
import csv
import json
import subprocess
import time
from concurrent.futures import ThreadPoolExecutor, as_completed
from datetime import datetime, timezone
from pathlib import Path
from openpyxl import Workbook
from openpyxl.styles import Font, PatternFill, Alignment

OUT=Path(r'D:\helper\November_2026_STREAM_Size_Comparison')
REMOTE='veto:veto-stream-logs/veto-stream-logs/11'
LOCAL=Path(r'Y:\Veto Logs Backup\DO NOT DELETE\source=stream\year=2026\month=11')
OUT.mkdir(exist_ok=True,parents=True)
START=time.monotonic()

def measure(day):
    remote=f'{REMOTE}/{day:02}'
    cache=OUT/f's3_day_{day:02}.json'
    if cache.exists():
        result=json.loads(cache.read_text())
        if result.get('ok') and result.get('remote')==remote:return result
    command=['rclone','size',remote,'--json','--checkers','2','--contimeout','15s',
             '--timeout','60s','--retries','1','--low-level-retries','2']
    completed=subprocess.run(command,capture_output=True,text=True,encoding='utf-8',timeout=1800)
    result=dict(day=f'2026-11-{day:02}',remote=remote,measured_at_utc=datetime.now(timezone.utc).isoformat())
    if completed.returncode:
        result.update(ok=False,error=completed.stderr[-1200:])
    else:
        value=json.loads(completed.stdout)
        result.update(ok=True,files=value['count'],bytes=value['bytes'])
    cache.write_text(json.dumps(result,indent=2))
    return result

def write_book(s3):
    local=[]
    for day in range(1,31):
        files=list((LOCAL/f'day={day:02}').rglob('*.parquet'))
        local.append(dict(day=f'2026-11-{day:02}',files=len(files),bytes=sum(p.stat().st_size for p in files)))
    raw_files=sum(r['files'] for r in s3);raw_bytes=sum(r['bytes'] for r in s3)
    parquet_files=sum(r['files'] for r in local);parquet_bytes=sum(r['bytes'] for r in local)
    summary=[dict(source='S3 STREAM raw objects',period='November 2026 / folders 01-30',files=raw_files,bytes=raw_bytes,
                  GB=raw_bytes/1e9,GiB=raw_bytes/2**30,location='s3://veto-stream-logs/veto-stream-logs/11/',status='30 dates measured'),
             dict(source='Processed STREAM Parquet',period='2026-11-01 through 2026-11-30',files=parquet_files,bytes=parquet_bytes,
                  GB=parquet_bytes/1e9,GiB=parquet_bytes/2**30,location=str(LOCAL),status='30 date partitions measured')]
    wb=Workbook();ws=wb.active;ws.title='Summary'
    headers=['Source','Period','Objects / files','Total bytes','Size GB (decimal)','Size GiB','Location','Status']
    ws.append(headers)
    for row in summary:ws.append(list(row.values()))
    ws.freeze_panes='A2';ws.auto_filter.ref='A1:H3'
    for row in range(2,4):
        ws.cell(row,3).number_format='#,##0';ws.cell(row,4).number_format='#,##0'
        for col in [5,6]:ws.cell(row,col).number_format='#,##0.00'
    detail=wb.create_sheet('Daily sizes')
    detail.append(['Date label','S3 objects','S3 bytes','S3 GB','Parquet files','Parquet bytes','Parquet GB'])
    byday={r['day']:r for r in s3}
    for row in local:
        raw=byday[row['day']];detail.append([row['day'],raw['files'],raw['bytes'],raw['bytes']/1e9,row['files'],row['bytes'],row['bytes']/1e9])
    detail.freeze_panes='A2';detail.auto_filter.ref=detail.dimensions
    notes=wb.create_sheet('Scope notes')
    notes.append(['Item','Detail'])
    for key,value in [
        ('Measured at UTC',datetime.now(timezone.utc).isoformat()),
        ('S3 scope',REMOTE+'; all listed objects, no transfers. S3 prefix encodes month/day, not year. Confirm source retention/year conventions.'),
        ('Processed scope',str(LOCAL)+'; recursively counted *.parquet only; no temporary partial files.'),
        ('Scope caution','S3 delivery-date folders and processed IST event-date partitions can differ at month boundaries and through late delivery, deduplication or processing rules. Storage totals alone do not certify equal records.'),
        ('Units','GB = 1,000,000,000 bytes; GiB = 1,073,741,824 bytes.'),
        ('Stored sizes','S3 totals are stored object bytes, including existing gzip compression. Parquet totals are the stored processed files; neither value is decompressed text size.'),
        ('Year evidence','Sample objects from prefix days 01, 15 and 30 had modification dates in November 2026. The S3 prefix itself has no year component; see s3_scope_samples.json.'),
        ('Measurement consistency','Per-day S3 listings were collected over time; this is not an atomic bucket snapshot. Each day cache records its measurement time.'),
        ('Size difference',f'Processed size is {100*(1-parquet_bytes/raw_bytes):.2f}% below S3 size. This is a storage comparison, not proof of lossless compression.'),
        ('Safety','Only read-only directory listings, metadata and rclone size were used. Shared data was not modified.')]:notes.append([key,value])
    for sheet in wb:
        for cell in sheet[1]:cell.font=Font(bold=True,color='000000');cell.fill=PatternFill('solid',fgColor='FFE1C7')
        for row in sheet.iter_rows(min_row=2):
            for cell in row:cell.alignment=Alignment(vertical='top',wrap_text=True)
        for col in sheet.columns:sheet.column_dimensions[col[0].column_letter].width=min(85,max(20,max(len(str(c.value or '')) for c in col)*.75))
        if sheet.title=='Scope notes':
            for i in range(2,sheet.max_row+1):sheet.row_dimensions[i].height=65
    wb.save(OUT/'November_2026_STREAM_S3_vs_Processed.xlsx')
    with (OUT/'summary.csv').open('w',newline='',encoding='utf-8-sig') as f:
        w=csv.DictWriter(f,fieldnames=list(summary[0]));w.writeheader();w.writerows(summary)
    (OUT/'size_comparison.json').write_text(json.dumps(dict(summary=summary,s3_daily=s3,processed_daily=local),indent=2))
    print('COMPLETE '+json.dumps(summary),flush=True)

def main():
    results=[]
    with ThreadPoolExecutor(max_workers=8) as pool:
        futures={pool.submit(measure,day):day for day in range(1,31)}
        for future in as_completed(futures):
            day=futures[future]
            try:result=future.result()
            except Exception as e:result=dict(day=f'2026-11-{day:02}',ok=False,error=str(e))
            results.append(result)
            progress=dict(completed_days=len(results),total_days=30,elapsed_seconds=round(time.monotonic()-START,1),
                          listed_bytes=sum(r.get('bytes',0) for r in results),failures=[r for r in results if not r['ok']])
            (OUT/'progress.json').write_text(json.dumps(progress,indent=2))
            print(json.dumps(dict(day=result['day'],ok=result['ok'],files=result.get('files'),bytes=result.get('bytes'),completed=len(results))),flush=True)
    failures=[r for r in results if not r['ok']]
    if failures:raise SystemExit('Incomplete S3 inventory; see progress.json; no completed workbook published')
    write_book(sorted(results,key=lambda r:r['day']))

if __name__=='__main__':main()
