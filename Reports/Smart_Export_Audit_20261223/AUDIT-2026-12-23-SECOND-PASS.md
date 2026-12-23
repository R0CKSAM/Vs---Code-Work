# Smart Export 2.7.6 — second audit

Date: 23 December 2026. Result: all checks listed below passed. Version 2.7.6 is loaded in the existing Chrome extension. This extends the [first audit](AUDIT-2026-12-23.md); the earlier audit is retained as a record of version 2.7.5.

## Findings fixed

| Finding | Resulting behavior |
| --- | --- |
| Export-only filter changed the preview but left totals and download readiness stale | Totals, preview and download buttons refresh together, including zero matching rows |
| Interrupted background work could leave a workspace locked | The workspace rechecks the actual worker state on focus/visibility and polls metadata every three seconds while another fetch is active; hidden pages stop polling |
| Reconnect remained clickable during a fetch | Source reconnect is disabled for the duration of the operation and restored afterwards |
| Repeated state notifications reread the same saved master | Lightweight status requests avoid the worker's full dataset read; the UI retains rows until source/data changes or an explicit refresh requires a read |
| A metadata refresh could supersede a delayed full refresh after introducing caching | Pending master invalidation survives concurrent refreshes; stale responses cannot overwrite a newer view |
| Clearing from one workspace needed to invalidate other open views | Clear now broadcasts a completion activity so other views reload the changed master |
| Recreating a missing Chrome alarm could reject outside the error handler | The promise is returned to the handler; the initialization failure is reported without an unhandled rejection |
| Slow duplicated ZIP checksum implementations | Excel and CSV archives share a table-based checksum; independent readers verified archive integrity |
| Unused UI state/helpers and stale comments | Removed unused imports, lookup/function, snapshot bookkeeping, old activity/coverage/preset state and an unreachable source guard. Retained the working legacy UI and database compatibility paths |
| Three preview labels had poor contrast | The tested text now meets a 4.5:1 contrast threshold against its actual background |
| Brand text overlapped header actions at 390 px | Narrow headers place the brand above wrapping actions; added an overlap regression |

The new resilience test was run before the fixes and reproduced the stale totals/buttons, redundant read, stale busy flag and reconnect issue. Additional tests reproduced the alarm rejection, low contrast and header overlap before their respective fixes.

## Verification

| Feature / path | Evidence |
| --- | --- |
| Core dates, filters, report selection and dataset isolation | Automated suites; live filters from the first audit; new real three-filter fetch |
| All report templates and source mappings | All 23 query templates executed and parsed again against the signed-in live Grafana datasource on 2.7.6. All 23 mapping checks passed against the 34 source panels |
| Live numerical parity | Country AU, completed IST day 22 December: all six GEO groups matched original live panel 20; both totals 541.9 minutes, no differences within 0.01 minute per group |
| Actual fetch, save and preview | UI controls used country AU AND state Victoria AND statusCode >= 0. One saved GEO row, 278.3 minutes; preview showed the matching scope |
| Excel download | An actual Chrome download completed. Its bytes matched the captured export. Openpyxl verified rows, dates, three filter definitions and bold black headers |
| CSV ZIP | The same UI export path generated the ZIP without another query. A Python ZIP/CSV reader verified its checksum, single expected CSV and exact values. A second OS download was suppressed for this test |
| Large saved data | 30 resilience checks at 1366×900 and 30 at 390×844 with 120,000 synthetic saved GEO rows. Preview remained bounded to four rows |
| Failure and retry | Simulated timeout, storage-save rejection, interrupted worker, concurrent refreshes, no matching data and reconnect locks passed; previous rows and choices were retained and retry worked |
| Settings, saved views and notifications | Existing browser suite: 78 checks at each desktop and narrow size. Covers schedule toggles, save/load/delete, confirmations, warnings, success dismissal, logs and troubleshooting |
| Scheduling | Automated due-time, completion-marker, no-duplicate-run, pause, lock and initialization-failure checks. The installed schedule was already off and remains off |
| IndexedDB and rollback | 13 checks against actual browser IndexedDB transactions, including a real failed insertion rolling back deletions and other selected reports |
| Validator | 20 pure checks plus 13 browser checks at each desktop/narrow width |
| Export robustness | 17 available-data checks; three workbook variants independently checked for missing versus zero, literal text, headers and formulas; 20,000-row XLSX/CSV archive readback passed |
| Source quality | Module syntax checks, private-binding scan and whitespace check passed. No additional unused private bindings were flagged by the scan |

The Node runner now executes **14 suites**, with zero failures. Its production background suite contains **43 checks**. Simulated cases demonstrate controlled failure behavior, not every possible production failure.

## Measurements

| Measured operation | Before | After |
| --- | ---: | ---: |
| Repeated control update with 120,000 saved GEO rows, desktop median | 29.2 ms | 1.9 ms |
| Generate a 20,000-row, one-metric Excel workbook, Node median | 170.7 ms | 115.7 ms |

Measurements use local synthetic data; repeated control updates benefit from the cache when inputs are unchanged. They do not predict Grafana query speed. Hardware load and data shape affect timings.

The live three-filter **fetch + save + preview** completed in **1.1673 seconds** for the one-row sample. The final fresh 22-query loop after the initial GEO capture took **5.3876 seconds**. That loop measures querying/parsing; it is not a full UI fetch/save benchmark for all panels.

## State and artifacts

The test data used a previously empty filtered dataset. Its current and legacy GEO records were removed after verification. Original configuration and saved-report summaries matched before/after the test. Original source tabs were retained; temporary source tabs were closed.

Evidence is under `D:\Vs - Code Work\Reports\Smart_Export_Audit_20261223`:

- `resilience_before.json`, `resilience_after.json`, `resilience_narrow_after.json` and desktop/narrow screenshots.
- `exports_before.json`, `exports_after.json`, `stress_20000.xlsx`, `stress_20000.zip`.
- `v276_e2e_verification.json`, verified live XLSX/CSV ZIP, and `v276_live_queries.json`.
- Physical Chrome download: `C:\Users\Intern\Downloads\Smart-Export-Audit-2.7.6-Smart-Export-Selected-2026-12-23.xlsx`.

## Remaining limits

These results support the tested workflows; they do not establish that every feature is bug-free under all conditions. Overnight scheduling, actual PC sleep/restart recovery and future upstream Grafana changes were not observed live in this session. All possible filter/operator combinations were not queried. Source-defined approximate distinct metrics and cumulative five-minute calculations retain their documented caveats.

After changing Grafana filters, use **Get data** before downloading. Downloads use saved data and the extension's selected completed IST dates.
