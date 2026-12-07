# Live Dash verification — 3 December 2026

Built locally in this folder, using the existing S3 rclone configuration. No shared lake files or other ETL services were changed.

Validated:

- All nine KPI calculations with a controlled request fixture, including HTTP 206, failed manifest requests, missing IDs, and the different watch-time denominator.
- Shared filters across cards, numeric validation, SQL injection rejection, and unavailable averages.
- Exactly-once file publication, replacement of changed objects, saved progress across restart, and retry behavior for failed gzip files.
- UTC folder selection for today's IST boundary and rejection of timestamps outside today.
- Real S3 access and live ingestion, with 516,867 retained request rows at the restart checkpoint. No file failures or rejected rows at that checkpoint.
- Actual Chrome rendering: nine cards, 79 filter fields, apply / clear filter, desktop and 390px mobile layout without horizontal overflow.
- Live API HTTP-status filtering and invalid-filter rejection.
- Forced-process restart recovered the DuckDB WAL and retained 9,848 completed-file ledger entries; ingestion resumed.

Eight automated checks pass. Browser QA results and screenshots are saved under `data/browser-qa` and excluded from Git with the runtime data.

Initial scan discovered approximately 702,000 files across both UTC folders intersecting today. Initial totals remain partial while the backlog loads. This is not a completed full-day report or a Grafana parity certification.

Differences from Grafana are explained in the UI and READ ME.txt: local exact distincts, missing identifier handling, source coverage, and unavailable Hydrolix enrichment. Watch time uses the six-second numbered-TS estimate; it is not measured playback telemetry.

The final graceful Stop/Start launcher check also passed. Saved progress resumed, and all eight automated checks passed again after the final changes.

## Update — 7 December 2026

- Added an interactive unique-IP time series with common filters, today / 1h / 3h / 6h ranges, 1 / 5 / 15 / 60 minute buckets, tooltips, keyboard selection, data table and CSV download.
- Added tests proving that resampling deduplicates IPs across a whole bucket, leaves absent buckets unknown, validates comparison windows, and aligns hourly buckets to IST. All ten automated checks pass.
- Chrome desktop/mobile checks passed for graph rendering, filtering, interval/range changes and page overflow.
- Queried the authenticated Grafana org 743/dashboard version 309 with no filters. Evidence includes a fixed-window KPI comparison and fifteen minute-level request/IP comparisons. The saved report explicitly documents mismatches, source backlog and missing channel-name enrichment.
- Fixed the stop launcher to recognize the existing relative-path launch command. Graceful restart retained completed-file progress.

## Approved channel tagging — 7 December 2026

- Imported 10 host rules, 6 host/path rules and 61 full-path rules from the user-provided shared profile. Source SHA-256 is recorded in channel_mapping.json and was verified unchanged after deployment.
- Added mapped_channel, channel_candidate and channel_tag_source. New requests are tagged at ingestion; existing requests were tagged in a transaction using 108 distinct host/path pairs. The live migration took 4.91 seconds without S3 redownloads.
- All nine KPI values were identical in the fixed-window before/after comparison. The live request count increased by two while ingestion continued; this is recorded separately in data/channel_mapping_verification.json. Only derived tag columns are modified by migration.
- Approximately 99.384% of requests in the checked window matched approved labels; the remaining 49,065 requests stayed Other.
- All fifteen automated checks pass, including comparison with the shared candidate/resolve functions, full-ID matching, staging restrictions, migration, mapping-version changes, and unchanged raw channel_name.
- Chrome tests passed for India TV filtering across the cards and graph, the existing HTTP filter, interval/range controls and mobile overflow.

## Channel trend charts — 7 December 2026

- Added Playtime by Channel and Total Users (Based on Uniq IP) as independent multi-line charts with shared range, bucket and label-source controls.
- Grouped-query totals preserve exact distinct users per channel over the selected range. Minutes follow Grafana panel 34's six-second numbered-TS rule; app-name mode also uses its populated-channel condition. Approved-map mode is explicitly labeled separately.
- Live query returned 48 approved channel groups and approximately 40,659 loaded channel/bucket points in about 1.56 seconds. Aggregated channel playtime summed exactly to the scoped eligible-segment estimate at that checkpoint.
- All eighteen automated checks pass, including per-channel deduplication, five-minute resampling, missing app-name exclusions, global filters, empty results and invalid controls.
- Chrome checks pass for both new charts, legend isolation/hiding/search, hover values, global channel filtering, range/interval controls, app-name mode, CSV content, and mobile overflow. CSV checking reads the generated Blob directly without relaxing the application's CSP.

## GEO charts — 7 December 2026

- Added Playtime by GEO (donut) and Unique Client IP by Geo (ranked bars), with country/state/city grouping, top-location controls, independent range, shared main filters, data table and CSV.
- Geo eligibility follows saved Grafana panels 20/53. Playtime is in minutes, with numbered TS/status/state rules. IPs use HTTP 200/206. Missing locations stay explicit; city/state labels retain hierarchy.
- Encoded location variants are normalized through a distinct-location lookup before grouping; no raw data is changed and unique IPs are deduplicated over merged spellings.
- Five geo checks cover request eligibility, missing fields, URL decoding, identical city names in different states, overlapping regional IPs, empty results and invalid controls. All 23 automated checks pass.
- Live queries returned 94 state groups, 40 country groups and 126 city groups in approximately 2.4–2.8 seconds at the measured checkpoint. Country coverage was 100%, state about 99.3% and city about 51.2% of HTTP 200/206 requests.
- Chrome checks passed for donut/bar rendering, hover details, country/city grouping, range/top controls, global channel filter, table data, CSV and mobile layout. The existing cards and channel graphs also passed their regression checks.
