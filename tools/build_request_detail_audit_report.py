import csv
import html
import json
from pathlib import Path
from openpyxl import Workbook
from openpyxl.styles import Font, PatternFill, Alignment

OUT=Path(r'D:\Vs - Code Work\Reports\Request_Detail_Audit_20261130')
a=json.loads((OUT/'audit.json').read_text());local=json.loads((OUT/'local_probe.json').read_text());probe=json.loads((OUT/'live_probe.json').read_text());master=json.loads((OUT/'master_probe.json').read_text())
frame=probe['data']['results']['A']['frames'][0]
live={f['name']:v[0] for f,v in zip(frame['schema']['fields'],frame['data']['values'])}
comparison=[dict(metric=k,request_detail=local[k],grafana=v,grafana_minus_detail=v-local[k],difference_pct_vs_detail=round(100*(v-local[k])/local[k],4) if local[k] else None) for k,v in live.items()]
with (OUT/'live_comparison.csv').open('w',newline='',encoding='utf-8-sig') as f:
 w=csv.DictWriter(f,fieldnames=list(comparison[0]));w.writeheader();w.writerows(comparison)
(OUT/'live_comparison.json').write_text(json.dumps(dict(window=probe['window'],comparison=comparison,master=master),indent=2))
checks=[
 dict(check='All 37 sampled master fields retained',result='PASS',detail='Master raw columns plus 13 parsed/enriched columns = 50 total columns.'),
 dict(check='Current master row count',result='PASS',detail=f'{a["rows"]:,} detailed rows = {a["master_current_rows"]:,} current master rows; count parity is not row-level checksum verification.'),
 dict(check='29 November IST bounds',result='PASS',detail=f'{a["stats"]["first_ist"]} through {a["stats"]["last_ist"]}; no out-of-day or invalid timestamps.'),
 dict(check='Numeric casting',result='PASS',detail='Raw statusCode, bytes and reqTimeSec remain strings. No non-null values failed the tested INTEGER, BIGINT and DOUBLE casts.'),
 dict(check='Parameter extraction and timestamp sample',result='PASS',detail=f'{a["extraction_sample_rows"]:,} rows checked against raw queryStr / UTC epoch; no mismatches. Not a full-file extraction validation.'),
 dict(check='Recovered identity metrics',result='RESTORED',detail='Device IDs, session IDs and raw UA support exact-scope distinct counts and IP+UA analysis.'),
 dict(check='Identity coverage',result='PARTIAL',detail='264,817 requests contain a device ID; 264,818 a session ID (about 0.94%). Only 12,712 of 11,629,576 TS requests contain these IDs (about 0.11%). Do not assign missing devices by IP alone.'),
 dict(check='City coverage',result='PARTIAL',detail='City missing on 52.2366% of requests. Missing geography was retained, not invented.'),
 dict(check='Channel fields',result='PARTIAL',detail='channel_name and channel are separate raw query parameters and often blank. Preserve both; exact Grafana channel-name fallback/extraction behavior still needs matching.'),
 dict(check='Scope of new export',result='ONE DAY',detail='Only stream_request_detail_2026-11-29.parquet was present. The earlier 1–24 November summaries have not gained detailed fields.'),
 dict(check='Live same-window request parity',result='SMALL GAP',detail='29 Nov 00:00–00:05 IST: master and request_detail both contain 34,582 requests / 356 IPs; Grafana has 34,614 / 358. The discrepancy is already present between master and Grafana in this window.'),
 dict(check='Live same-window device/session parity',result='PASS IN PROBE',detail='23 distinct nonblank device IDs and 23 session IDs on both sides. Five-minute check only, not a full-day identity reconciliation.'),
 dict(check='CP and real player engagement',result='NOT ADDED',detail='No cp field. CMCD and measured player/heartbeat availability is not established by the request-count metrics; true viewing and concurrency remain unproven.'),
]
wb=Workbook();wb.remove(wb.active)
for name,records in [('Checks',checks),('Field completeness',a['fields']),('Live five-minute check',comparison)]:
 ws=wb.create_sheet(name);ws.append(list(records[0]))
 for r in records:ws.append(list(r.values()))
 ws.freeze_panes='A2';ws.auto_filter.ref=ws.dimensions
 for c in ws[1]:c.font=Font(bold=True,color='000000');c.fill=PatternFill('solid',fgColor='FFE0C5')
 for row in ws.iter_rows(min_row=2):
  for c in row:c.alignment=Alignment(wrap_text=True,vertical='top')
 for col in ws.columns:ws.column_dimensions[col[0].column_letter].width=min(90,max(20,max(len(str(c.value or '')) for c in col)*.7))
 for i in range(2,ws.max_row+1):ws.row_dimensions[i].height=60 if name=='Checks' else 30
wb.save(OUT/'Request_Detail_Audit.xlsx')
def table(records,keys):
 esc=lambda x:html.escape(str(x))
 return '<div class="scroll"><table><thead><tr>'+''.join('<th>'+esc(k.replace('_',' '))+'</th>' for k in keys)+'</tr></thead><tbody>'+''.join('<tr>'+''.join('<td>'+esc(r.get(k,''))+'</td>' for k in keys)+'</tr>' for r in records)+'</tbody></table></div>'
restored=[r for r in a['fields'] if r['field'] in ['device_id','session_id','UA','reqPath','queryStr','statusCode','bytes','request_ist','city','channel_name','channel','content_title','content_type','category_name','app_platform','app_device','decoded_os','decoded_platform','isp']]
content=f'''<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Request detail audit — 29 November</title><style>body{{font:15px/1.55 system-ui;margin:0;color:#17324f;background:#f3f6fa}}header{{background:#15314f;color:white;padding:28px 5%}}main{{max-width:1250px;margin:auto;padding:24px}}section{{background:white;border:1px solid #dce5ef;border-radius:12px;padding:24px;margin:20px 0}}h1{{margin:0}}.note{{border-left:5px solid #e46b24;background:#fff1e5;padding:16px}}.scroll{{overflow:auto}}table{{width:100%;border-collapse:collapse;font-size:14px}}td,th{{padding:11px;border-bottom:1px solid #e1e7ef;text-align:left;vertical-align:top}}th{{background:#ffe2ca;color:#111}}td:first-child{{font-weight:650}}code{{overflow-wrap:anywhere}}a{{color:#ac410d}}</style><header><h1>The missing detail is now retained</h1><p>Request-level STREAM export · 29 November 2026 · audited 30 November</p></header><main>
<section><h2>Result: most Grafana capability gaps are closed</h2><p><b>1 file · 28,191,301 requests · 50 columns · 1.33 GB.</b> Raw requests, original timestamps, paths, status, bytes and UA are retained; device/session IDs and content/app metadata are extracted separately. This is a detailed fact table, unlike the earlier minute summary.</p><p class="note">Correct schema does not guarantee complete identity coverage or identical Grafana populations. Device/session IDs remain sparse, city is incomplete, raw numeric fields need casting, and only 29 November has been exported.</p></section>
<section><h2>Audit checks</h2>{table(checks,['check','result','detail'])}</section>
<section><h2>Full-file field completeness</h2>{table(restored,['field','type','populated_rows','missing_pct'])}<p>Missing means null/blank; percentages count raw requests here. Raw UA has one missing request, which rounds to 0.0000% at four decimal places. Missing IDs are not filled with synthetic values.</p></section>
<section><h2>Live comparison — 29 November, 00:00–00:05 IST</h2><p>Same end-exclusive window, organization 743, no filters. Diagnostic counts exclude blank IDs and use exact distincts; they are not automatically identical to Grafana headline panels that use approximate uniq(). Successful manifests means all successful .m3u8 requests, not the narrower master-manifest view proxy.</p>{table(comparison,['metric','request_detail','grafana','grafana_minus_detail','difference_pct_vs_detail'])}<p>The 32-request and two-IP gaps also exist in the current master partition. This points to an upstream population/reconciliation issue rather than request_detail dropping those rows in this window. Late delivery, deduplication or other causes have not been established by this check.</p></section>
<section><h2>Use this file correctly</h2><ul><li>Use original reqTimeSec for UTC range filtering or request_ist for explicit IST ranges. The latter is an IST wall-clock timestamp without a timezone tag.</li><li>Cast statusCode to INTEGER and bytes to BIGINT before filters and sums. Keep the raw strings for traceability.</li><li>Apply the same Grafana request-path/status/filename conditions before deriving eligible segment counts, six-second request-hour estimates and successful TS byte sums.</li><li>Keep device_id and session_id as identifiers, not people counts. App labels and decoded UA labels are separate dimensions.</li><li>Do not attribute all TS traffic/watch time to a device using a shared IP. Most TS requests do not contain a device/session ID.</li><li>Preserve request_detail as the detailed layer; generate smaller minute/channel/geo tables separately. Re-export other dates when historical detailed analysis is needed.</li><li>Only row counts were compared across the entire master/export. Full raw-column checksum equality and full-day Grafana numerical parity remain unverified.</li></ul></section>
<section><h2>Evidence</h2><p><a href="Request_Detail_Audit.xlsx">Excel audit</a> · <a href="field_completeness.csv">50-field completeness CSV</a> · <a href="audit.json">Audit JSON</a> · <a href="live_comparison.csv">Live comparison CSV</a> · <a href="live_probe.json">Grafana query evidence</a></p><p>No shared files were modified; reports contain aggregate evidence, not raw IP/device/session values.</p></section></main></html>'''
(OUT/'comparison.html').write_text(content,encoding='utf-8')
print('Created comparison.html and Request_Detail_Audit.xlsx')
