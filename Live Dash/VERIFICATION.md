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
