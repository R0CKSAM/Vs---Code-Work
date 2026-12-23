import assert from 'node:assert/strict';
import {buildPickedWorkbook,buildReportWorkbook} from '../multi-xlsx.mjs';
import {DEFAULT_DASHBOARD_URL} from '../core.mjs';
const url=new URL(DEFAULT_DASHBOARD_URL);
url.searchParams.set('var-filter','country|=|IN');
url.searchParams.set('var-hdx_query_errors','DO_NOT_EXPORT_DIAGNOSTIC');
url.searchParams.set('api_key','DO_NOT_EXPORT_UNRELATED_URL_PARAMETER');
const rows={geo:[{date:'2026-10-20',country:'IN',state:'Delhi',city:'',playtime_minutes:12}]};
const meta={report:'geo',selection:{geo:['playtime_minutes']},from:'2026-10-20',to:'2026-10-20',requestedFrom:'2026-10-19',requestedTo:'2026-10-21',dashboardUrl:url.href};
for(const blob of [buildPickedWorkbook(rows,meta),buildReportWorkbook(rows,meta)]){
 const xml=Buffer.from(await blob.arrayBuffer()).toString('utf8');
 assert(!xml.includes('Ad hoc Grafana filters are not supported'));
 assert(xml.includes('Grafana dashboard filters')&&xml.includes('country')&&xml.includes('IN'));
 assert(xml.includes('Grafana organization')&&xml.includes('743'));
 assert(xml.includes('Requested date range')&&xml.includes('2026-10-19 to 2026-10-21'));
 assert(!xml.includes('DO_NOT_EXPORT_DIAGNOSTIC')&&!xml.includes('DO_NOT_EXPORT_UNRELATED_URL_PARAMETER'));
}
const plain=Buffer.from(await buildPickedWorkbook(rows,{...meta,dashboardUrl:DEFAULT_DASHBOARD_URL}).arrayBuffer()).toString('utf8');
assert(plain.includes('None (unfiltered dataset)'));
const unspecified=Buffer.from(await buildPickedWorkbook(rows,{...meta,dashboardUrl:undefined}).arrayBuffer()).toString('utf8');
assert(unspecified.includes('Source-filter metadata was not supplied'));
console.log('PASS filtered workbook provenance, requested dates and sanitized source metadata');
