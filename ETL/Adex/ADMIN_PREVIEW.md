# Adex admin on port 8850

The original dashboard on port 8842 uses the top-level `app.py`, `import_data.py`, `templates/`, and `static/`. Make preview changes in `preview_8850/`, which has its own Flask application, templates, importer, and assets. Launch the preview through `local_preview.py`. Its uploads and accounts stay in `instance/preview/`. The two apps still share reporting helpers and reference workbooks.

Run `..\..\venv\Scripts\python.exe -B local_preview.py --local-revenue` from ETL/Adex for the local RevenueLive directory. Omit the flag for standalone mode. The preview binds to loopback and mounts at `/Adex`. Its session cookie, permissions, uploads, versions and activity are local to the preview. Keep the instance directory private and out of version control.

## Comparing UI versions

The login page and account menu show the environment and release, for example `Local · v7.1` or `Live · v7.1`. The automatic build code stays in asset URLs for browser caching. Refreshing the page or restarting the server keeps the same release.

Run these steps from `ETL/Adex` with the project Python interpreter.

1. Update the production checkout's remote reference with `git -C ../../vetorptdashboard fetch origin main`. Choose `patch` for fixes (7.0 → 7.0.1), `minor` for features or UI improvements (7.9 → 7.10), or `major` for a redesign or architecture change (7.10 → 8.0).
2. Run `python release_adex.py minor` with the chosen type. It calculates the candidate from `origin/main` and writes `preview_8850/VERSION`. Repeat preparation as needed. Verify the preview on 8850. Run `python -m unittest check_release_adex` to simulate publication entirely on disk.
3. Promote and stage the reviewed Adex changes in `vetorptdashboard`, preserving its production authentication and database integration. Include the version reader on the first release. Leave `adex/VERSION` to the release command.
4. Only after deployment approval, run `python release_adex.py minor --publish` with the same type. This fetches main, checks the candidate, writes the version, commits the staged Adex files and pushes main. A direct Git push bypasses versioning. If the push fails, inspect the local release commit and remote branch before retrying. Verify the live label and affected flows after restart.

## Access

- The single Owner manages Super Admins, Viewers, RevenueLive links, channel and date settings, source gaps, rates, activity and system logs. The Owner cannot be assigned or changed in User access.
- Super Admins create local Viewers, edit access, enable or disable accounts, end sessions and reset passwords. They can only manage Viewers whose entire dashboard access is within their own sections and channels. The Owner handles broader access. Editing a Super Admin does not rewrite existing Viewer accounts.
- The Owner and Super Admins share the full Excel queue across all channels, even when their dashboard channels are limited. Both can review another person's file, download originals and change reports, publish corrections, replace covered rows, discard reviews, archive and unarchive files, withdraw eligible publications, delete eligible archived sources and restore snapshots. History records the submitter and the decision maker. Only one review can be active at a time.
- Viewers can read assigned reports and manage their own password. They cannot manage accounts or workbooks.
- In User access, select individual dashboard sections, an entire group or all 16 sections for a Super Admin or Viewer. New accounts start with Overview selected. Master Agency, Sister Agency, Brand and Extra each have their own permission. Overview still includes its summary metrics and insights. Page access does not remove every reference to a subject from other pages.
- V1–V3 are layouts for the same five report groups. Only granted groups appear in those layouts. V4 is a separate combined report. Advertiser includes Compare advertisers, and Opportunities includes Agency & zone details. The previous full-access selection is recognized without a database migration.
- Dashboard access follows the intersection of assigned sections and `preview_sections.json`. An empty list pauses report access. Channel access defaults to all current and future channels when the person managing access has unrestricted channels. Select individual published channels to restrict report queries and exports.
- Local temporary passwords require a change at first sign-in. Changing a password, saving permissions or disabling an account ends existing sessions. Generate a single-use recovery code under My account while signed in, store it privately, and use the recovery checkbox on the sign-in form if needed. Password changes invalidate recovery codes. Recovery email delivery is not configured.

## Smart Upload

Open Excel uploads, choose one Dashboard Data workbook and select Review upload. The filename does not determine which records change. The preview compares the mapped values and the number of copies of each row. A matching workbook needs no action.

- New rows are additions. For a proposed correction, the unmatched old and new rows must pair one to one on date, channel, advertiser, brand and description. The workbook has no unique spot identifier, so check the proposed matches. Download the Excel comparison to see both sets of values.
- Publish changes applies additions and proposed corrections. It keeps unmatched published rows and holds back unmatched incoming rows on channel-days with unresolved differences.
- Use Replace covered channel-days when the file is complete for each included channel and date. Confirming this removes the missing rows on those channel-days and includes the held rows. An entirely absent channel-day always stays untouched. If an archived batch overlaps the upload, resolve its visibility before uploading.
- Each publication over existing data saves a snapshot. Restore history rolls back the entire dataset, including later edits. Archiving a correction file does not undo it. Corrections retain the original batch assignment. New rows belong to the incoming batch. For revised batches use Restore history if individual withdrawal is unavailable.

## Activity and recovery

Activity filters and CSV use IST. Verification checks the local event chain. Earlier records imported from the old audit table are labelled legacy. Previous workbook history remains separate. Prior events cannot be reconstructed. Keep the session key with protected backups of the journal. A local integrity check cannot detect replacement of the entire database and its key with an older copy. Arrange independent off-host backups and monitoring before deployment.

The first replacement after this upgrade saves the previously published Parquet dataset under `instance/preview/versions`. Each restore saves the current dataset first. Snapshot restore changes the dataset only. It does not undo permissions or rate cards. Older original Excel files are unavailable. Monitor disk space since snapshot history has no automatic deletion. The request log rotates at 5 MiB with five backups. Activity history is retained separately.

## Reporting controls

Use Channels to add workbook names, set reporting labels, normalize logos, archive channels, or preview and undo reporting groups. Original channel names continue to govern permissions and rate cards. India TV is the fixed reference channel. Grouping adds FCT and keeps distinct spots, including days with overlapping data. A viewer must have access to all group members to see them combined.

Use Dates to hide or restore dates for all reports. The owner can limit viewers to yesterday in India time. The default remains the latest published date. Admin directory totals are raw published totals.

New validated workbooks are retained locally under `instance/preview/sources`. Archive hides an upload from reports and the published totals. Unarchive shows its rows again if still published. The stored snapshot still includes archived rows for duplicate checking. Unpublish withdraws the rows a tracked upload added. To recover, restore the pre-withdrawal snapshot or submit the original file for a fresh duplicate review. Only archived files with no live rows can be permanently removed.

The historical workbook predating batch tracking cannot be withdrawn individually or downloaded. When a single historical upload matches the untagged rows by row count, seconds, channel count and dates, the next Smart Upload publication carries its original ID forward. Snapshot restore keeps the archive settings. Keep sufficient disk space for snapshots, change reports and sources.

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
