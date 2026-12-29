# Adex admin on port 8850

The original dashboard on port 8842 uses the top-level `app.py`, `import_data.py`, `templates/`, and `static/`. Make preview changes in `preview_8850/`, which has its own Flask application, templates, importer, and assets. Launch the preview through `local_preview.py`. Its uploads and accounts stay in `instance/preview/`. The two apps still share reporting helpers and reference workbooks.

Run `..\..\venv\Scripts\python.exe -B local_preview.py --local-revenue` from ETL/Adex for the local RevenueLive directory. Omit the flag for standalone mode. The preview binds to loopback and mounts at `/Adex`. Its session cookie, permissions, uploads, versions and activity are local to the preview. Keep the instance directory private and out of version control.

## Access

- The existing local administrator is the protected owner. The owner manages administrators and uploaders, can restore snapshots and can inspect recent requests.
- Administrators manage viewers, Excel, activity and rate cards. Administrators have access to all enabled reports and all channels.
- Uploaders can review, append, download and discard their own workbooks across all channels. Only one upload can be reviewed at a time. Uploaders cannot see the dashboard, other uploaders' files, user management, activity, system logs or rate cards.
- In User access, select individual viewer sections, an entire group or all 16 sections. New viewers start with Overview. Master Agency, Sister Agency, Brand and Extra each have their own permission. Overview still includes its summary metrics and insights. Page access does not remove every reference to a subject from other pages.
- V1–V3 are layouts for the same five report groups. Only granted groups appear in those layouts. V4 is a separate combined report. Advertiser includes Compare advertisers, and Opportunities includes Agency & zone details. The previous full-access selection is recognized without a database migration.
- Viewers can use the intersection of their assigned sections and `preview_sections.json`. An empty list pauses report access. Channel access defaults to all current and future channels. Select individual published channels to restrict the underlying report queries and exports.
- Local temporary passwords require a change at first sign-in. Changing a password, saving permissions or disabling an account ends existing sessions. Generate a single-use recovery code under My account while signed in, store it privately, and use the recovery checkbox on the sign-in form if needed. Password changes invalidate recovery codes. Recovery email delivery is not configured.

## Activity and recovery

Activity filters and CSV use IST. Verification checks the local event chain. Earlier records imported from the old audit table are labelled legacy. Previous workbook history remains separate. Prior events cannot be reconstructed. Keep the session key with protected backups of the journal. A local integrity check cannot detect replacement of the entire database and its key with an older copy. Arrange independent off-host backups and monitoring before deployment.

The first replacement after this upgrade saves the previously published Parquet dataset under `instance/preview/versions`. Each restore saves the current dataset first. Snapshot restore changes the dataset only. It does not undo permissions or rate cards. Older original Excel files are unavailable. Monitor disk space since snapshot history has no automatic deletion. The request log rotates at 5 MiB with five backups. Activity history is retained separately.

## Reporting controls

Use Channels to add workbook names, set reporting labels, normalize logos, archive channels, or preview and undo reporting groups. Original channel names continue to govern permissions and rate cards. India TV is the fixed reference channel. Grouping adds FCT and keeps distinct spots, including days with overlapping data. A viewer must have access to all group members to see them combined.

Use Dates to hide or restore dates for all reports. The owner can limit viewers to yesterday in India time. The default remains the latest published date. Admin directory totals are raw published totals.

New validated workbooks are retained locally under `instance/preview/sources`. Archive hides an upload from reports and the published totals. Unarchive shows its rows again if still published. The stored snapshot still includes archived rows for duplicate checking. The owner can unpublish just the rows a tracked upload added. To recover, restore the pre-withdrawal snapshot or submit the original file for a fresh duplicate review. Only archived files with no live rows can be permanently removed.

The historical workbook predating batch tracking cannot be withdrawn individually or downloaded. It can be archived and unarchived when it is the only historical upload and its row count, seconds, channel count and dates match the untagged rows. No rows are rewritten. Snapshot restore keeps the archive settings. Keep sufficient disk space for both snapshots and sources.

## Integration boundary

The opt-in launcher reads the development database connection from `../RevenueLive/.env` and starts read-only transactions against loopback. It refuses production settings. The app factory also accepts a `revenue_connect` callback compatible with RevenueLive's `Database.connect`. Under User access, the owner can choose Add account, enter an Adex login email, check Use a RevenueLive password and select an active identity. Complete any required password change in RevenueLive first. Selecting a directory entry sets the role. The external ID is pinned locally. Users sign in with the Adex email and their RevenueLive password. Disabling the external account, changing its password or changing its role invalidates the linked session on the next check. Adex grants remain independent. Standalone mode denies linked sign-ins if RevenueLive is unavailable.

Email invitations and recovery are optional for local accounts. Enable only with `ADEX_ENABLE_MAIL=1`, an HTTPS `APP_URL` origin, `SMTP_HOST`, `SMTP_FROM` and optionally `SMTP_PORT` (587), `SMTP_USERNAME` and `SMTP_PASSWORD` in the process environment. The sender uses STARTTLS. The single-use code expires in 30 minutes. Password changes and disabling an account revoke pending codes. Keep this off for a loopback-only deployment.

The directory was checked with local MariaDB. Sign-in and revocation tests used synthetic identities and a test mailbox. Before deployment verify restricted database credentials, real account mapping, HTTPS-only cookies, proxy behavior and email delivery in staging. The workbook queue expects one application process. Keep the local preview off the public network.

## Regression tests

The yearly channel and zone tables use the dates from the last selected reporting year, projected once onto each year. For example, if the latest upload stops on 18 December, the monthly year-to-date comparisons also stop on 18 December in earlier years. Weekly comparisons match reporting weeks and weekdays. The Overview total still includes the entire selection. The reconciliation script checks yearly tables against the raw publication as well as checking Overview.

From ETL/Adex run

```powershell
..\..\venv\Scripts\python.exe -B -m unittest -v check_admin_control check_workbook_admin check_report_dates
..\..\venv\Scripts\python.exe -B check_overview_ranges.py
```
