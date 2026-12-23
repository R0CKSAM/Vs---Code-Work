import assert from 'node:assert/strict';
import {testAvailableExport} from './test-available-export.mjs';
const result=await testAvailableExport();
assert(result.checks>=17,'Available-data export checks did not execute');
assert.equal(Object.keys(result.workbooks).length,3);
console.log(`PASS ${result.checks} available-data export checks, including missing GEO and three Excel variants`);
