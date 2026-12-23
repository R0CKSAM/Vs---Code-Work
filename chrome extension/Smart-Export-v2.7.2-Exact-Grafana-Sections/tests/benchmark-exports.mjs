import fs from 'node:fs';
import {performance} from 'node:perf_hooks';
import {buildPickedWorkbook} from '../multi-xlsx.mjs';
import {buildCsvZip} from '../csv-zip.mjs';
const rows=Array.from({length:20000},(_,i)=>({date:'2026-10-20',country:'IN',state:'Delhi',city:`City ${i}`,playtime_minutes:i/10}));
const meta={selection:{geo:['playtime_minutes']},from:'2026-10-20',to:'2026-10-20',perMetricSheets:true};
const measures=[];
for(let i=0;i<4;i++){
 const started=performance.now(),blob=buildPickedWorkbook({geo:rows},meta);
 const milliseconds=performance.now()-started;
 if(i)measures.push(milliseconds);
 if(process.argv[3]&&i===3)fs.writeFileSync(process.argv[3],Buffer.from(await blob.arrayBuffer()));
}
const csv='date,city,value\r\n'+rows.map(r=>`${r.date},${r.city},${r.playtime_minutes}`).join('\r\n');
const started=performance.now(),archive=buildCsvZip([{name:'geo.csv',csv}]);
const result={rows:rows.length,workbook_median_ms:[...measures].sort((a,b)=>a-b)[1],workbook_samples_ms:measures,csv_zip_ms:performance.now()-started,csv_zip_bytes:archive.length};
if(process.argv[2])fs.writeFileSync(process.argv[2],JSON.stringify(result,null,2));
if(process.argv[4])fs.writeFileSync(process.argv[4],archive);
console.log(JSON.stringify(result));
