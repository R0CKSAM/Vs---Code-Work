"""Compare one authenticated Grafana aggregate snapshot with the same local window."""
from pathlib import Path
import csv
import datetime as dt
import html
import json
import urllib.parse
import urllib.request
from openpyxl import Workbook,load_workbook
from openpyxl.styles import Font,PatternFill

ROOT=Path(__file__).resolve().parents[1]
DEST=ROOT/'data'/'comparison'
IST=dt.timezone(dt.timedelta(hours=5,minutes=30))
LABELS={'devices':'Device users','sessions':'App sessions','ips':'Unique IP users',
        'new_devices':'New device users','returning_devices':'Returning device users',
        'ip_ua_sessions':'IP + UA sessions','views':'Master manifest views',
        'hours':'Estimated watch hours','avg_minutes':'Average watch minutes'}


def api(path,**args):
    return json.load(urllib.request.urlopen('http://127.0.0.1:8788/'+path+'?'+urllib.parse.urlencode(args),timeout=60))


def build(grafana_file):
    DEST.mkdir(parents=True,exist_ok=True)
    g=json.loads(grafana_file.read_text(encoding='utf-8'))
    if not g.get('metrics') or not g.get('minute_comparison'):
        raise RuntimeError('A successful KPI and minute-series Grafana capture is required.')
    end=g['to_ms_exclusive']/1000;start=g['from_ms']/1000
    local=api('api/metrics',at=end,**{'from':start})
    status=api('api/status');status.pop('fields',None)
    series=api('api/series',at=end,**{'from':g['minute_comparison']['from_ms']/1000},interval=60)
    lookup={p['time']:p for p in series['points']}
    rows=[]
    for point in g['minute_comparison']['rows']:
        p=lookup.get(point['bucket'],{});gv=point['users'];lv=p.get('users')
        rows.append({'time_ist':dt.datetime.fromtimestamp(point['bucket'],IST).isoformat(),
                     'grafana_users':gv,'local_users':lv,'users_difference':None if lv is None else lv-gv,
                     'grafana_requests':point['requests'],'local_requests':p.get('requests'),
                     'request_difference':p.get('requests',0)-point['requests']})
    metrics=[]
    for key,title in LABELS.items():
        gv=g['metrics'][0][key];lv=local[key]
        metrics.append({'metric':title,'key':key,'grafana':gv,'local':lv,
                        'difference':None if lv is None or gv is None else round(lv-gv,2),
                        'difference_percent':None if lv is None or not gv else round((lv-gv)/gv*100,3)})
    from_label=dt.datetime.fromtimestamp(start,IST).isoformat();to_label=dt.datetime.fromtimestamp(end,IST).isoformat()
    result={'window_from_ist':from_label,'window_to_exclusive_ist':to_label,'filters':[],
            'grafana':g,'local':local,'local_status':status,'metrics':metrics,'minute_comparison':rows,
            'minute_user_exact_matches':sum(r['users_difference']==0 for r in rows),
            'minute_request_exact_matches':sum(r['request_difference']==0 for r in rows)}
    stamp=dt.datetime.fromtimestamp(end,IST).strftime('%Y%m%d_%H%M')
    (DEST/f'comparison_{stamp}.json').write_text(json.dumps(result,indent=2),encoding='utf-8')
    for name,records in [('kpi',metrics),('minute',rows)]:
        with (DEST/f'{name}_comparison_{stamp}.csv').open('w',encoding='utf-8-sig',newline='') as f:
            writer=csv.DictWriter(f,fieldnames=list(records[0]));writer.writeheader();writer.writerows(records)
    notes=[
        'Snapshot: 7 December 2026, all STREAM channels, no filters, end exclusive.',
        'Both sources queried with the same fixed time window and exact distinct counts; blank app IDs excluded.',
        f"Native Grafana device/session panel values include their own blank-ID rules: {g['metrics'][0].get('native_panel_devices')} / {g['metrics'][0].get('native_panel_sessions')}.",
        f"Local S3 backlog at capture: {status['pending_files']:,} files. This is not a completed parity certification.",
        f"Eligible TS with channel_name: local {local['segments_with_channel_name']:,}; Grafana {g['metrics'][0]['segments_with_channel_name']:,}. The average uses different populated subsets because channel enrichment is absent locally.",
        'IP + UA session difference is unresolved. It cannot be explained as approximate-unique rounding; source coverage and UA transformation need investigation.',
        'Per-minute users are distinct within each minute. Do not sum them to obtain daily unique users.'
    ]
    workbook=Workbook();sheet=workbook.active;sheet.title='KPI comparison'
    sheet.append(['Metric','Grafana exact','Local exact','Local minus Grafana','Difference %'])
    for row in metrics:sheet.append([row[k] for k in ['metric','grafana','local','difference','difference_percent']])
    minute=workbook.create_sheet('Minute comparison');minute.append(list(rows[0]))
    for row in rows:minute.append(list(row.values()))
    meta=workbook.create_sheet('Scope and limitations');meta.append(['From IST',from_label]);meta.append(['To IST (exclusive)',to_label])
    for note in notes:meta.append([note])
    for sh in workbook:
        sh.freeze_panes='A2';sh.auto_filter.ref=sh.dimensions
        for cell in sh[1]:cell.font=Font(bold=True,color='FFFFFF');cell.fill=PatternFill('solid',fgColor='153454')
        for col in sh.columns:sh.column_dimensions[col[0].column_letter].width=38 if col[0].column==1 else 26
    path=DEST/f'Grafana_vs_Local_{stamp}.xlsx';workbook.save(path)
    check=load_workbook(path,read_only=True);assert check['KPI comparison'].max_row==10;check.close()
    def fmt(value):return 'N/A' if value is None else f'{value:,.2f}'.rstrip('0').rstrip('.') if isinstance(value,float) else f'{value:,}' if isinstance(value,int) else html.escape(str(value))
    table=''.join('<tr>'+''.join(f'<td>{fmt(r[k])}</td>' for k in ['metric','grafana','local','difference','difference_percent'])+'</tr>' for r in metrics)
    minute_table=''.join('<tr>'+''.join(f'<td>{fmt(r[k])}</td>' for k in ['time_ist','grafana_users','local_users','users_difference','grafana_requests','local_requests'])+'</tr>' for r in rows)
    maximum=max(r['grafana_users'] for r in rows)*1.1;w=900;h=230
    def line(key,css):
        points=[(60+i*(w-90)/max(1,len(rows)-1),h-35-(r[key] or 0)/maximum*(h-65)) for i,r in enumerate(rows)]
        d=' '.join(('M' if i==0 else 'L')+f'{x:.1f},{y:.1f}' for i,(x,y) in enumerate(points))
        return f'<path d="{d}" class="{css}"/>'
    svg=f'<svg viewBox="0 0 {w} {h}" role="img" aria-label="Unique IP users: Grafana and local minute counts">'+line('grafana_users','compare-grafana')+line('local_users','compare-local')
    for i,r in enumerate(rows):
        if i%3==0 or i==len(rows)-1:svg+=f'<text x="{60+i*(w-90)/max(1,len(rows)-1):.1f}" y="{h-10}" text-anchor="middle" class="chart-axis">{html.escape(r["time_ist"][11:16])}</text>'
    svg+='</svg>'
    report=f'''<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Grafana and Local — comparison snapshot</title><link rel="stylesheet" href="/style.css"></head><body><main class="comparison-page"><header><strong>STREAM · Grafana comparison</strong><a href="/">Back to Live Dash</a></header><section class="intro"><div><p class="eyebrow">SAVED SNAPSHOT · 7 DECEMBER 2026</p><h1>Same window. Two sources.</h1><p class="sub">{html.escape(from_label)} to {html.escape(to_label)} (exclusive) · all channels · no filters.</p></div></section><div class="error">The sources do not fully match. Local backfill is still pending. IP+UA sessions and average watch time need further reconciliation.</div><section class="panel report-panel"><h2>KPI comparison</h2><div class="report-table"><table><thead><tr><th>Metric</th><th>Grafana exact</th><th>Local exact</th><th>Difference</th><th>Difference %</th></tr></thead><tbody>{table}</tbody></table></div></section><section class="panel report-panel"><h2>Unique IP users · minute comparison</h2><p class="small"><span class="legend-grafana">Grafana</span> · <span class="legend-local">Local S3</span> · IST · last 15 minutes of this snapshot</p>{svg}<details class="chart-table"><summary>Minute values</summary><div><table><thead><tr><th>Time IST</th><th>Grafana IPs</th><th>Local IPs</th><th>Difference</th><th>Grafana requests</th><th>Local requests</th></tr></thead><tbody>{minute_table}</tbody></table></div></details></section><section class="panel report-panel"><h2>Scope and limitations</h2>{''.join('<p>'+html.escape(n)+'</p>' for n in notes)}</section></main></body></html>'''
    (DEST/'comparison.html').write_text(report,encoding='utf-8')
    print(json.dumps({'excel':str(path),'from_ist':from_label,'to_ist_exclusive':to_label,'metrics':metrics,'pending_files':status['pending_files']},indent=2))


if __name__=='__main__':
    import argparse
    parser=argparse.ArgumentParser();parser.add_argument('grafana_json',type=Path)
    build(parser.parse_args().grafana_json)
