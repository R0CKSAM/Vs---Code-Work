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

## Platform and OS cliIP charts — 7 December 2026

- Added Unique Client IP by Platform and Unique Client IP by OS. Both use exact distinct non-empty cliIP, including requests without device IDs and all matching HTTP statuses. Original nine KPIs are unchanged.
- Classification uses the actual saved Grafana v309 ordered platform/OS rules (panels 58/55), URL-decoded once. Missing UA is explicit; unmatched values remain Others. UA categories are inferred from reported strings, not verified hardware identities.
- A distinct-UA lookup and Arrow join avoids wide per-request classification expressions. A 200,000-row synthetic aggregation passed in 0.534 seconds, including IP overlap across categories.
- All 26 automated tests pass, covering ordered rule precedence, case sensitivity, decoding, missing UA/IPs, all-status scope, absent device IDs, per-category IP overlap, filters, empty results and invalid ranges.
- Live fixed-window check: 8,445 distinct IPs across 8,510,616 requests, exactly matching the existing unique-IP KPI and request total for the same cutoff (15 minutes behind live to avoid changing recent arrivals between calls). Query took 1.212 seconds; ingestion stayed active.
- Chrome checks pass for 22 platform and 7 OS groups, main channel filtering, independent last-hour range, both CSV dimensions and mobile overflow. The existing nine cards, time series, channel/GEO charts and controls also passed regression checks. Evidence: data/client_chart_verification.json and data/browser-qa/result.json.

## Local ETL UA enrichment — 7 December 2026

- Added a compact 4,750,595-byte local reference containing all 136,641 ETL UA hashes, compiled from the existing shared lookup without API calls or shared writes. Stored in data/reference/ua_lookup.parquet; schema metadata records source SHA-256, sync time and adapter version.
- Runtime loads the local reference once, caches normalized-UA classification and joins one small distinct-UA table to requests. Chart requests do not touch Z: or call a decoding API. Manual sync validates the entire new reference before atomic replacement; restart loads it.
- Original explicit platform signatures retain priority. Medium/high-confidence brand/model labels enrich unmatched platforms, and OS labels use the lookup with FireOS precedence preserved. The inconsistent ETL device_type field is deliberately unused. ETL normalization exactly matches five-pass unquote_plus, whitespace collapse and UTF-8 SHA-256.
- All 28 automated checks pass, including nested encodings/plus signs, missing reference fallback, cached use after reference removal, explicit FireOS precedence, new/missing UAs and rejection of low-confidence enrichment. Existing aggregation/filter checks continue to pass.
- Measured reference initialization: 0.968 seconds once; first 100 classifications 2.8 ms; 10,000 cached classifications about 1 ms. Warm synthetic aggregation over 200,000 rows took 0.042 seconds. These are measured local timings, not guaranteed end-to-end refresh times.
- Live fixed-window check: 8,651 exact cliIPs across 8,777,413 requests matched the unchanged KPI/query totals. The lookup matched 8,772,667 requests (99.946%); remaining UAs fell back to the existing rules. Full API query measured 2.31 seconds including startup/other live requests. Evidence: data/ua_lookup_audit/live_verification.json and performance.json.
- Final Chrome run passed with 130 platform and 15 OS categories. Lookup coverage text, global filters, range changes, CSV exports and mobile layout passed; all nine cards and the existing channel/GEO/time-series controls also passed. Evidence: data/browser-qa/result.json.


## LAN workspace, accounts and UI audit - 7 December 2026

- Replaced the prototype listener with authenticated Flask/Waitress on loopback and checksum-verified Caddy HTTPS on port 8789. Added Viewer/Admin accounts, forced temporary-password changes, revocable sessions, CSRF/origin/network/host enforcement, password throttling and transactional last-admin protection.
- Added administration UI for user creation, names/roles, disable/enable, password reset and access activity. Runtime/auth/CA/log files have private Windows ACLs. Account forms use POST even without JavaScript; proxy logs omit request URLs. Password hashes use Argon2id.
- Cleaned the dashboard into five views with lazy chart loads, shared filters, responsive navigation, a collapsed mobile filter panel and explicit limited-coverage marking for the watch-time average. Existing nine formulas are unchanged.
- 44 automated tests pass. Chrome over actual trusted HTTPS passed login/password-change/admin/viewer flows, chart/filter/CSV interactions and mobile layout, with zero runtime exceptions. Eight simultaneous authenticated readers shared the same result in 2.27 seconds. Artifacts are in data/browser-qa and data/lan_load_check.json.
- Checked 24 resolved Python dependencies with OSV; updated urllib3 to 2.8.0 and rechecked with zero known findings. Exact versions are in requirements-lock.txt.
- Graceful restart succeeded; ingestion resumed. Generated a verified local account/config/reference/CA backup with the single real initial administrator; temporary QA accounts/sessions were removed and their audit history retained. Current-user startup is installed; it is not a Windows service.
- Full production sign-off is pending the administrator firewall rule, client trust plus a second-device test, initial administrator password change and the operational hosting/off-host-backup arrangements. See AUDIT-PRODUCTION-2026-12-07.md for scope, evidence and limitations.


## Minimal gradient sign-in - 7 December 2026

- Rebuilt the login page with a blue/lilac/coral aurora, a compact frosted card, two labeled fields and a gradient sign-in button. Styling is scoped to login; account/admin screens retain their existing layout.
- Added an accessible Show/Hide password button and explicit loading state. Sign-in still uses JSON POST and the native form remains POST if JavaScript is unavailable. Motion is disabled for reduced-motion preferences and small screens.
- Focused Chrome checks passed real HTTPS sign-in, invalid-credential feedback, password visibility, desktop layout, 390px and 320px layouts, 50px button target and reduced-motion handling, with zero runtime exceptions. Temporary audit accounts were removed.
- Evidence: data/browser-qa/login-result.json, login-gradient-desktop.png and login-gradient-mobile.png. Reusable check: tests/login-check.mjs with the protected fixture created by tests/prepare_browser_qa.py.


## ISP / ASN networks view - 7 December 2026

- Added a Networks view with provider/ASN grouping, ranked distinct-cliIP bars, time ranges, top/search controls, hover/keyboard values, detail table, CSV and all main dashboard filters. The view loads only when selected.
- Provider names, network types and registration countries come from a validated 1,011,826-byte local snapshot of the existing ETL ASN cache: 8,958 valid ASN records, including 8,933 named providers. Runtime reads local memory; no API calls/shared writes/network-drive reads are needed for chart refresh.
- Normalizes AS prefixes, leading zeros and URL-encoded numeric values. Missing/invalid/zero ASNs and valid-unmapped ASNs remain explicit. Provider grouping unions its ASNs before exact IP deduplication; the overall distinct-IP count is calculated independently.
- 49 automated checks pass. Added coverage for cross-provider IP overlap, multiple ASNs per provider, all-status counts, missing app IDs, missing IP/ASN values, empty scopes, filters, reference validation/atomic replacement, absent-reference fallback and invalid controls. Anonymous network API access is rejected.
- Native aggregation over 200,000 synthetic requests passed in 0.707 seconds. Live fixed-window query matched 9,769 exact IPs and 9,731,853 requests against the unchanged KPI endpoint; it returned 498 ASNs, 477 named providers and 99.99% resolved request coverage in 2.937 seconds. See data/network_verification.json.
- Browser evidence is recorded in data/browser-qa/network-result.json and network-desktop/mobile.png. Provider/ASN controls, search/no-match state, table, CSV, global channel filtering and responsive navigation are exercised. Existing auth and hosting deployment gates remain unchanged.


## Veto Stream Live login reference - 7 December 2026

- Matched the supplied white/navy/orange reference: original Veto PNG, STREAM LIVE wordmark, left-aligned compact form, orange submit action and a large decorative orange play graphic. Mobile uses a small cropped corner motif without overlapping the form.
- Copied C:/Users/Intern/Downloads/veto-logo.png byte-for-byte into web/veto-logo.png. It is served anonymously as image/png from an explicit static allowlist; no external asset dependency was introduced.
- All 16 access/web/backup checks passed, including public PNG delivery and protected data APIs. Focused Chrome checks passed valid/invalid sign-in, POST forms, Show/Hide, desktop and 390px/320px layouts, 52px submit target and zero runtime errors. Temporary test accounts were removed.
- Evidence: data/browser-qa/login-result.json, login-veto-desktop.png and login-veto-mobile.png. The app and HTTPS proxy were restarted successfully; ingestion progress was retained.


## Compact dashboard layout - 7 December 2026

- Dashboard content now uses the available width (up to 2240 CSS pixels), with smaller headings/padding, a compact status row and filters closed by default. Active filter chips remain visible and removable outside the closed filter panel. Errors automatically expand status details.
- Moved repeated explanations into accessible data-note disclosures while keeping selected GEO/UA/provider coverage in their summary. Primary chart controls remain visible; full definitions, freshness and processing details are still available.
- Nine KPIs use two rows on wide screens; channel charts share a row at >=1600px. GEO/client panels retain responsive layouts. Login and admin page styling are excluded from the compact dashboard selectors.
- Measured at 1920x900: GEO's first chart moved from y=944.92 to y=375.50 (569.42 pixels / 60% less space above charts). Both GEO panels end at y=761.50 and the page fits the 900px viewport. Content width increased from 1420 to 1920px.
- Chrome passed shared filter add/remove, chips visible with filters closed, expanded status/data notes, all view rendering, wide channel layout, 1366px laptop layout, 390px and 320px responsive layouts and 44px mobile controls, with zero runtime exceptions. No analytics definitions changed.
- Evidence: data/browser-qa/layout-baseline.json, layout-result.json and compact-*.png. Reusable tests/layout-check.mjs compares against the baseline. Temporary QA accounts and sessions were removed.

## Sign-in typography and feedback - 7 December 2026

- Removed the access-help footer. Matched the latest supplied reference with a 250px original logo, centered 28px STREAM LIVE wordmark, bold 54px heading, 22px field labels and 30px submit label. Removed the redundant play icon beside the wordmark. Smaller screens use a 210px logo, 23px wordmark, 46px heading, 20px labels and 58px submit target.
- Login errors use a warm orange notice, clear heading, navy explanation and accessible focus. Incorrect credentials mark the fields; editing clears stale errors. Session notices use a neutral navy treatment. Server errors, request limits, malformed replies, connection failures and timeouts show actionable text without exposing raw server details. Duplicate submissions are blocked while a request is pending.
- Focused Chrome checks passed real invalid/valid sign-in, Show/Hide, simulated 401/403/429/503, malformed replies, network/timeout recovery, duplicate submission prevention, session expiry notice and 390px/320px layouts. No runtime exceptions; temporary QA accounts and sessions removed.
- Evidence: data/browser-qa/login-result.json and login-veto-error-desktop/mobile.png.

## Dashboard loading feedback - 7 December 2026

- Added a navy/orange orbit indicator, contextual loading label and faded dashboard for startup, full refreshes and independent chart controls. Suggestions retain their inline feedback. Short requests avoid flashing the indicator; visible loading feedback stays for at least 250ms. The overlay leaves navigation usable, announces status to assistive technology and respects reduced-motion preferences.
- Each operation releases its own loading token in finally. Superseded chart requests cannot hide a newer request's indicator. Errors and timeouts clear the fade and leave retry controls available. Initial account verification now has a 15-second timeout and startup connection failures show an actionable message.
- Chrome checks passed all chart views and filters, desktop/laptop/mobile layouts, held-request fading and accessibility, failure cleanup, overlapping/aborted requests, successful chart completion, timeout cleanup and mobile reduced-motion feedback. Login checks also passed after the shared auth change, with zero runtime exceptions. Temporary QA users and sessions were removed.
- Evidence: data/browser-qa/layout-result.json, loading-desktop.png and loading-mobile.png. Analytics definitions and ingestion are unchanged.

## Graph hover and number readability - 7 December 2026

- Replaced full-width graph hover strips with compact white/navy/orange inspection cards: large exact values, explicit units, aligned secondary counts, complete labels and provisional/missing-data notices. Cards stay within the viewport and render labels as text.
- Audience inspection adds a selected-point marker and two crosshairs, with mouse, touch, arrow keys, Home/End and Escape support. Channel inspection emphasizes the nearest series while fading others; legend hover/focus highlights its line. GEO, platform, OS and network bars have full-row hover targets, exact-value cards and keyboard focus feedback. Donut slices and their legend rows highlight together. KPI and table hover states improve contrast without changing calculations.
- Focused Chrome checks passed exact tooltip values against the rendered chart table/bar labels, mouse inspection, keyboard navigation, Escape, mobile bounds, touch retention/outside dismissal, channel legend emphasis, linked donut focus, all chart views and literal handling of untrusted labels. Zero runtime exceptions. Temporary QA accounts and sessions were removed.
- Evidence: data/browser-qa/hover-result.json and hover-overview-desktop/mobile.png, hover-channels-desktop.png. Reusable check: tests/hover-check.mjs.

## Email-based account access - 7 December 2026

- Sign-in and user administration now use email addresses, including email input validation, case normalization, duplicate rejection and a 254-character limit. APIs return email as the account identifier. The existing private SQLite column is retained to preserve account IDs and relationships. Admins can update other users' email addresses; changes revoke their sessions and create an audit event.
- Migrated account ID 1 from the legacy admin login to smarth.sarin@vetostreaming.com after creating a verified account/configuration backup. Compared all stored account fields: password hash, role, status and password-change flag were preserved. Account database integrity passed. Local bootstrap/recovery tools now use email. This remains server-managed email/password authentication, without email verification or SSO.
- All 19 access/web/backup tests passed, including email aliases, invalid/duplicate/long addresses, email-change rollback, session revocation and legacy migration. Live Chrome tests passed email sign-in, error states, user creation, disabling/enabling, password reset/change, audit history, viewer restrictions, chart/CSV functions and mobile layout. Zero runtime exceptions. Temporary accounts/sessions removed; only the configured administrator remains.
- Service restarted successfully with persisted dashboard data. Evidence: data/email-login-migration.json, data/browser-qa/login-result.json and result.json. Backup: data/backups/workspace_20261207_131432_036741.zip.

## Auto-refresh controls - 7 December 2026

- Auto-refresh starts enabled with a 30-second default. Added an adjacent Every selector for 15/30 seconds and 1/2/5 minutes, with the interval remembered locally in the browser. Green/on and red/off styling includes a state dot, explicit text and aria-pressed. Refresh now is navy blue. Controls retain 44px targets on mobile.
- Timer replacement is immediate when the interval changes; pausing clears it, resuming refreshes immediately, hidden tabs stop polling and returning refreshes data. Requests retain the existing overlap guard. The displayed calculated-at note uses the selected interval. S3 ingestion remains independent.
- Chrome observed a real automatic metrics refresh after 30,019ms, without page navigation. Pause blocked subsequent timer work, manual refresh worked while paused, interval changes left one timer, preference survived navigation and 390px/320px layouts passed. Zero runtime exceptions; temporary accounts removed.
- Evidence: data/browser-qa/refresh-result.json, refresh-active/paused-desktop.png and refresh-mobile.png. Test: tests/refresh-check.mjs.

## Eight-character password minimum - 7 December 2026

- Reduced the minimum for account creation, password changes, admin resets and local recovery to 8 characters. Maximum remains 128; browser validation and messages match server policy. Existing account passwords are preserved.
- All 20 access/web/backup tests passed, including acceptance of 8/128 characters and rejection of 7/129 across password operations. Live Chrome completed account creation, reset, mandatory change and sign-in using isolated eight-character test passwords, plus existing dashboard/role checks, with zero runtime exceptions. Temporary accounts removed. Service restarted successfully and ingestion progress retained.

## Filters first, open by default - 7 December 2026

- Moved the filter bar before today's ingestion status in the document and desktop layout. Filters open by default; the status card occupies the right column with expandable Details. Below 1150px they stack with filters first. Narrow filter controls wrap without horizontal overflow. Applied chips remain available when Filters is manually collapsed.
- Chrome passed default-open and left/right placement checks, applying/removing filters, status and data-note disclosures, all chart views, desktop/laptop/390px/320px layouts, and the existing loading/error/overlap checks. Zero runtime exceptions. Temporary QA accounts removed. Evidence: data/browser-qa/layout-result.json and compact-*.png.

## Header refresh and permanent compact filters - 7 December 2026

- Moved refresh/auto-refresh/interval controls into the top header and removed the large page-title block. Active tab headings remain available to screen readers. Filters are now a permanent section, with compact fields and helper text in a narrow left column. The remaining desktop width belongs to processing status; file progress and calculated-at details start expanded.
- Browser layout/filter/loading checks passed across chart views. A final preview verified refresh controls on the first header row at 1920/1366/960px, visible progress and permanent filters at every size, and no page overflow or brand/account overlap at 390/320px. Phone headers wrap controls while retaining 44px touch targets. Temporary test accounts removed.
- Evidence: data/browser-qa/header-result.json, header-compact-desktop.png and header-compact-mobile.png. No changes to calculations or ingestion.

## Minimal filter bar and styled choice menus - 7 December 2026

- Removed the filter heading, All data badge and persistent suggestion-count/helper text. Clear all appears only when filters exist. Field and Match use matching styled menus; fields support search. Replaced the native datalist with an editable, styled value suggestion menu that supports arbitrary values, keyboard selection, Escape/Tab, pointer and touch.
- Popups stay within the visible viewport, reposition for resizing/keyboard changes, and close on outside interaction. Loading, no-match and failure messages appear inside the open menu. Labels are rendered as text. Debounced suggestion requests ignore stale responses and invalidated field/query snapshots. Choosing a suggestion does not apply a filter prematurely.
- Focused Chrome checks passed field search, real Tab navigation, value selection/application, clear, empty operators, freeform filters, delayed/out-of-order results, failure/Escape recovery and actual touch selection at 390px/320px without overflow. The dashboard/account/role/CSV browser regression also passed with zero runtime exceptions. Temporary QA accounts removed.
- Evidence: data/browser-qa/filters-result.json, filters-fields-desktop.png and filters-values-desktop/mobile.png. Reusable check: tests/filters-check.mjs. An existing admin browser-test wait now waits for the created account to reach the table before clicking Manage.

## Overall look-and-feel audit - 7 December 2026

- Reviewed all six dashboard views at 1920/1366/390/320px, plus sign-in, account and administration at desktop and phone sizes (33 page/viewport combinations and the user dialog). No page overflow, clipped KPI values or unnamed visible buttons were detected. Inspected screenshots for hierarchy, spacing and branding as well as DOM measurements.
- Fixed inconsistent account/admin branding by using the original Veto logo. Phone GEO charts now place the donut above a full-width legend so names and numbers remain readable. Compact phone admin headers and responsive team rows expose name/email, role, state, last sign-in and Manage without horizontal scrolling. Desktop team actions stay visible while scrolling.
- Added clear role/state badges, readable activity names, full account-name/email hover labels, a named administration dialog, keyboard-focusable table regions and consistent touch targets. Account text wraps safely. Dialog, table and status changes preserve roles, password policy and authentication behavior.
- Final checks passed all dashboard views, sign-in/account/admin layouts, dialog naming, and the existing account creation/disable/enable/password-reset/change/viewer restrictions plus CSV/filter browser regression. Additional 390px/320px admin checks found no clipped cells and confirmed every Manage action and state badge remains available. Zero browser runtime exceptions. Temporary QA users and sessions removed; real accounts preserved.
- Evidence: data/browser-qa/ui-audit-before.json, ui-audit-result.json, admin-mobile-result.json, audit-*.png and result.json. Audit script: tests/ui-audit.mjs. This review covers the local UI and browser behavior; prior LAN deployment checks remain separate.

## Processing status at the bottom - 7 December 2026

- Moved the complete S3 status/progress/calculated-time section after the footer, as the last dashboard block. Filters remain at the top. Status updates and expandable Details are preserved; errors still surface in the existing top error notice.
- Live desktop (1920px) and mobile (390px) checks confirmed the status is after the chart content, is the final block, contains current progress/calculated text and introduces no horizontal overflow. Temporary QA accounts removed. Evidence: data/browser-qa/bottom-status-result.json.

## Logo-triggered Home menu - 8 December 2026

- The dashboard logo/hamburger opens a left-side Home drawer. Moved Refresh now, auto-refresh, interval, account, administrator navigation, date and sign-out into it. Added Dashboard overview navigation while preserving filters and the existing selected-view controls. Refresh now closes the drawer to reveal loading feedback; auto-refresh settings remain usable inside it.
- The modal drawer locks background scrolling, contains keyboard focus, closes through Escape/Close/backdrop, restores focus to the logo and respects reduced motion. Phone controls retain 44px targets. Sign-out failures show a recoverable alert inside the menu. Admin visibility and server authorization are unchanged.
- Focused Chrome checks passed opening/content, keyboard focus wrap, Escape, backdrop, pause/resume colors, interval changes, manual refresh, Home navigation without a reload, 390px/320px bounds, sign-out failure/retry and successful logout. Dashboard/account/role/CSV browser regression and all 33 visual page/viewport checks also passed, with zero runtime exceptions. Temporary QA accounts removed; real accounts preserved.
- Evidence: data/browser-qa/menu-result.json, home-menu-desktop/mobile.png, ui-audit-result.json and result.json. Test: tests/menu-check.mjs.

## Filters inside the header - 8 December 2026

- Moved the existing filter section into the dashboard header. Logo, tabs and filters share a row on wide screens; laptop and phone layouts wrap without hiding controls. Existing custom menus, applied filters and the Home drawer are preserved.
- Layout checks passed at 1920/1700/1600/1366/960/768/390/320px with no header overlap or page overflow. Field search, keyboard/Tab navigation, suggestion selection, filter apply/clear, freeform and empty-value filters, stale-response protection, failure recovery and mobile touch checks passed with zero runtime exceptions. Temporary accounts removed.
- Evidence: data/browser-qa/header-filters-result.json, header-filters-desktop/mobile.png and filters-result.json.

## Workspace footer and processing status in Home - 8 December 2026

- Moved workspace branding/footer text and the complete live S3 status into the Home drawer. Removed both from the main dashboard. The existing status, latest-request, progress and calculated-time IDs continue receiving updates; Details remains expanded initially. The drawer scrolls when needed and resets to the top when reopened.
- Updated focus handling so the status disclosure participates in the drawer's keyboard focus loop. Menu interaction, refresh, interval, Home navigation, sign-out/error recovery and 390px/320px checks passed. Additional 1366px/390px/320px checks confirmed branding and live progress/calculated text are present without horizontal overflow or clipped paragraphs. Temporary accounts removed.
- Evidence: data/browser-qa/menu-result.json, menu-status-result.json and home-menu-status-mobile.png.


## VOD performance and shared CMS catalogue - 8 December 2026

- Added VOD content/category tables, summary totals, title/key search, metric sorting,
  category drill-down, CSV export, catalogue history and explicit metric definitions.
- Exact distinct IPs are calculated at content/category/overall scope independently.
  Renames retain host/key identity. Views are successful master/index/main/playlist
  requests, not confirmed starts; watch hours assume 6 seconds per successful TS.
- Catalogue uses a separate local SQLite database with current mappings, append-only
  change history and import audit. Missing metadata is retained; contradictory imports
  roll back; repeated imports do not multiply records or activity. Current CMS labels
  are applied retrospectively for comparison, without claiming exact historical labels.
- Added authenticated admin/CSRF-protected import, refresh, cancel and progress APIs.
  Only loopback administrators can trigger the interactive host refresh; LAN admins can
  import exports. General request bodies remain limited to 16 KB; catalogue uploads are
  limited to 20 MB within a bounded 24 MB transport envelope. No CMS passwords/cookies
  are copied. Static assets expose no catalogue records or user secrets.
- The first private Playwright browser received CMS Access denied. The Windows workflow
  was changed to the user's normal signed-in Chrome via UI Automation. This was tested
  live against the CMS export: reset category/status, set 2000-01-01 through 2026-12-08,
  and click Download. Discovered that CMS requires both dates and returns UTF-8 CSV with
  an XLS suffix; parser and UI now accept that actual export format.
- Live refresh imported 4,185 distinct host/key records (3,975 with category metadata).
  A second automatic refresh checked the same 4,185 records and saved zero changes.
  Fixed-window request, view, unique-IP and estimated-hour totals stayed unchanged.
- In the fixed-window live sample (327 identified assets), estimated-hour metadata
  coverage improved from 17.31% to 36.85% for titles and 14.87% to 16.45% for categories.
  The export does not cover every active key, and 210 imported records lack categories;
  unresolved metadata remains visible instead of being guessed.
- 66 Python checks passed, including catalogue idempotence/history, malformed/incomplete
  exports, real CMS XLS/CSV format, XLSX, strict host scoping, SQL/filter injection,
  exact category distincts and API authorization/CSRF. Real Chrome simulated-CMS tests
  exercised download/validation/import success and invalid-download rollback.
- Isolated browser checks passed title-change import, history, invalid-file feedback,
  preserved previous data, CSV and widths 1360/768/390 with no JS runtime errors.
  A separate live browser check loaded the real mapped VOD data without API/UI errors.
- Evidence: data/browser-qa/vod-browser-result.json, vod-sync-result.json,
  vod-live-mapped.json, vod-desktop.png, vod-mobile.png and vod-live.png.
- Historical VOD request retention is not implemented here. A live CMS export is a
  current catalogue snapshot, not a complete history of all metadata edits/deletions.

- Final dashboard/account/admin/CSV/role browser regression passed after making
  viewport screenshots wait for layout (Chrome full-page capture briefly returned
  zero width). All 37 UI page/viewport combinations passed, including VOD at
  320/390/1366/1920px. VOD also passed desktop/tablet/phone import checks.
  Temporary QA users and their sessions were removed after verification.


## Grafana reference UI ? 9 December 2026

Inspected the signed-in TrafficPeak Sessions & Users Monitoring dashboard in the
existing Chrome window. STREAM now uses matching charcoal surfaces, thin panel
borders, large centered green KPI values in a 3 x 3 desktop grid, a collapsible
stats row, a compact top filter/time/refresh toolbar, full-width channel plots
and brighter series colours. Existing Veto branding and account pages remain.
HTTP duration selection, GEO all-status/success columns, filters and downloads
are retained. No analytics calculation or ingestion definition changed here.

Validation:
- `python tests/grafana_theme_browser_check.py`: isolated synthetic logs and
  accounts; all six views at 1920, 1366, 768, 390 and 320 pixels passed without
  page overflow or clipped numbers. Native browser render, not static markup.
- Keyboard graph tooltip, dark filter controls, duration selector, collapsible
  stats, filter apply, GEO CSV with both HTTP columns and Home menu Escape pass.
- Zero JavaScript exceptions and failed HTTP requests in that browser run.
- `python tests/test_access.py`: 20 account, session, authorization, CSRF, cache,
  backup and API checks pass. Edited JavaScript files pass syntax checks.
- Desktop/mobile QA screenshots and machine-readable result:
  `.tmp/live-dash-grafana-qa/` at workspace root. These contain fixture data.
- Local service and LAN proxy restarted cleanly; new stylesheet returned HTTP
  200 with text/css, and both service health checks passed.



## Single-page sections ? 9 December 2026

Removed tab navigation and view hiding. Stats, Channels, Geography, Platforms/OS,
Networks and VOD now follow one another on a single page, all expanded by default.
Native details rows support collapse/reopen. Old section hashes open and scroll to
that section. Desktop filters and refresh controls remain visible when scrolling.
All expanded sections refresh with the same global filters and end time. A two-
worker queue avoids six simultaneous chart queries. Collapsed rows skip scheduled
loads and refresh on reopening. Section-specific busy feedback keeps the page
usable; individual chart errors do not prevent other charts finishing.
VOD invalidation clears stale content when shared filters change.

`python tests/grafana_theme_browser_check.py` passed with isolated native browser,
accounts and CDN fixtures: all six rows present simultaneously; ordered section
positions; zero tabs; initial peak of two chart queries; 30 section/viewport checks
at 1920/1366/768/390/320; no overflow or clipped KPI numbers; every chart endpoint
received the global filter; exact duration toggle and GEO CSV preserved; collapsed
GEO skipped its request and reloaded on reopen; an intentional network-panel 503
left other charts available and recovered on refresh. Zero JavaScript exceptions.
The recorded 503 is an intentional fixture response, not a production failure.
Full-page fixture preview: `.tmp/live-dash-grafana-qa/single-page-desktop.png`.


## Complete source panel coverage - 9 December 2026

Compared against the live Grafana API snapshot, dashboard version 309. Added
all missing panels and reproduced the nine source rows in order: 34 data panels,
including the 3x3 KPI grid, summary table, ten one/five-minute audience graphs,
four viewership statistics, viewership-minute plot, two channel plots, Popular
Content, and six GEO/platform/OS pies. Networks and VOD follow the source rows.

Five-minute results reproduce the source SQL's sum-of-minute-counts semantics
and omit groups without five present minutes. Source panel 70's all-request
count is retained and explained; it differs from panel 3's master-only views.
Bandwidth includes unnumbered successful TS responses. Local distincts and
UA lookup labels are not claimed to equal Grafana approximate aggregates.

Validation uses isolated fixtures and accounts, never production data writes:
- Five calculation checks cover cumulative versus distinct counts, incomplete
  buckets, success-only numbered segments, all successful TS bandwidth, channel
  denominator, Popular Content eligibility, filters, empty scopes and separate
  Device ID/IP distribution totals.
- Browser check asserts all 34 panel IDs, all nine source rows in source order,
  eleven open sections and eleven new series; no tabs; five viewport widths
  from 320 to 1920; no page overflow or clipped numbers; maximum two initial
  chart requests; global filter propagation, CSV, keyboard tooltips, collapse
  and reopen, empty scopes, and isolated source/network failures and recovery.
- Existing 11 pipeline, 5 UA/client and 20 access/API checks passed.
- Production API returned 693 minute and 138 five-minute points, 53 titles,
  and viewership totals from 5,745,037 matching requests in 2.58 seconds during
  the spot check. This measures one request, not a throughput guarantee.
- Backend and LAN HTTPS proxy restarted healthy; new assets return HTTP 200;
  the new data endpoint rejects anonymous access with HTTP 401.

Fixture screenshots and detailed results: .tmp/live-dash-grafana-qa/ at workspace
root. These contain synthetic data. Page layout coverage is distinct from a
numerical reconciliation of Grafana and local S3 ingestion.


## Production readiness audit - 9 December 2026

Verdict: approved for continued internal use on the hosting PC, within the
existing today-only S3 analytics scope. LAN HTTPS is healthy on the host with
certificate verification. A connection/login from another physical LAN device
is still a rollout acceptance check; host-side testing cannot prove firewall
reachability or client certificate trust. This is not an internet deployment
or a zero-bug guarantee, and no sustained multi-user capacity claim was tested.

Fixed findings:
1. Concurrent cache waiters could receive an expired snapshot when its owner
   failed to refresh it. Waiters now receive only that calculation's result or
   an explicit failure; a stale cache entry cannot masquerade as fresh data.
2. Filter changes retained the old IP/session summary, platform totals, GEO
   legend and VOD coverage text. They now clear immediately, including while
   the new metrics request is delayed. Old duration data cannot be restored
   by changing the HTTP selector during the pending refresh.
3. Superseded VOD search/filter requests kept consuming work. The client now
   cancels obsolete requests and retains its generation guard. Cancellation
   prevents stale rendering; a query already executing on the server may
   still finish, so this is not a server-side query interruption guarantee.
4. Shared account/catalogue API requests had no deadline. They now time out
   after 60 seconds, release timers/listeners and provide a readable retry
   message. Existing external cancellation signals remain effective.
5. Workspace backup omitted the CMS catalogue database and title history.
   Backups now use SQLite's online backup for that database, include WAL
   commits, check integrity and include it in the archive checksum manifest.

Validation:
- 74 Python tests pass, including calculations, ingestion/retry/restart,
  channel/UA/GEO/ASN mapping, catalogue imports/history, simulated CMS browser
  export, auth/roles/CSRF/session expiry, coalescing failures and online backup.
- Real headless Chrome with independent fixture logs/accounts: all 34 panel
  IDs in source order; 55 section/viewport checks from 320 to 1920 pixels;
  zero JavaScript exceptions; global filters, CSV, keyboard interaction,
  empty results, delayed filter responses, failure/recovery, collapsed rows
  and cancellation of an obsolete VOD search pass.
- Intentional 503 responses are fixture fault injections, not production errors.
- Changed JavaScript passes Node syntax checks; pip check reports no broken
  dependencies. This does not constitute a package vulnerability scan.
- Local health HTTP 200; LAN HTTPS health HTTP 200 with CA verification.
- Verified backup saved under data/backups on the hosting PC. Backups contain
  account hashes and private LAN CA material and should remain restricted.

Remaining operational limits: today-only request retention; S3 publication and
scan latency; approximate watch time from six-second segments; local exact
counts/UA labels may differ from Grafana. Remote LAN client acceptance and a
sustained load test are still needed before claiming fleet-wide/24x7 readiness.


## Grafana filter interaction and appearance - 9 December 2026

Inspected the live signed-in Grafana ad-hoc variable and replaced the former
Field/Match/Value form with its compact `filter | + label = value` arrangement.
The shared filter chips now sit inside the control. Dark search menus, blue
field names, muted operators, inline remove/clear controls and a small Enter
button follow the reference. Choosing a suggested value applies immediately;
manual values support Enter. Existing chips can be edited in place or cancelled
without changing the active query. Empty/not-empty operators apply directly.
All existing filter operators and server validation remain available.

Native browser checks pass for the 34 panels at five viewport widths, plus
in-place edit/replacement, cancellation without mutation, suggestion auto-apply,
empty scopes, global filter propagation and keyboard interactions. No JavaScript
exceptions. Screenshots: .tmp/live-dash-grafana-qa/filter-desktop.png and
filter-applied-desktop.png at the workspace root (synthetic fixture data).
