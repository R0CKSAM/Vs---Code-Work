# Veto YouTube Live

The dashboard reads collector Parquet files and active journals from the
2026 YouTube archive on Z:. It runs independently of the YouTube collector,
STREAM War Room, and RevenueLive.

## Open locally

Open http://127.0.0.1:8822/ on the machine running the dashboard.
From the workspace root:

~~~powershell
.\venv\Scripts\python.exe -m pip install -r '.\ETL\Yt Dash\requirements.txt'
.\venv\Scripts\python.exe '.\ETL\Yt Dash\app.py' bootstrap
.\venv\Scripts\python.exe '.\ETL\Yt Dash\app.py' serve
~~~

The initial admin credentials are in instance/local-login.txt. Keep the file
private. Set a new password interactively and remove the bootstrap note once
it is no longer needed:

~~~powershell
.\venv\Scripts\python.exe '.\ETL\Yt Dash\app.py' user --username admin --role admin
.\venv\Scripts\python.exe '.\ETL\Yt Dash\app.py' user --username reporting --role viewer
~~~

The server listens on loopback. For shared access, install Waitress, put an
HTTPS reverse proxy in front of it, set YT_DASH_TRUSTED_HOSTS to the approved
hostname, and run serve --https-cookie. Use a service account with read access
to the archive and a private writable --instance directory. Set --archive or
YT_DASH_ARCHIVE to the approved UNC path if the service account does not see
the mapped drive. Keep instance/ out of source control and protect it with
filesystem permissions. The proxy should limit sign-in requests because the
app groups its own login rate limit by the process's direct peer address.

Passwords are hashed. Login and logout require CSRF tokens. Sessions expire
after eight hours, and password changes revoke existing sessions. Admins can
read the latest 100 audit events at /api/audit. Both roles can view and export
all dashboard data.

## How counts work

- A date selection can span up to 31 calendar days. Today's view refreshes
  every 30 seconds.
- The chart shows one-minute counts for a single day. For longer ranges, it
  shows the peak minute in each displayed band. The CSV always uses minute rows.
- Combined concurrency sums reported live video counts within each minute.
  A person may appear in multiple streams. The latest KPI shows channel coverage.
- Missing counts stay blank. An explicit no-live result contributes zero.
  Minutes with no reported counts appear as gaps. Historical dates can be partial.
- Chart.js is served from the existing RevenueLive vendor asset.

## Insight tabs

The seven insight tabs load only when opened. The global date and channel
filters apply to each tab. Same-time comparison and Channel share use the
selected end date. The comparison loads up to seven prior dates.
Cold reads load selected channel files where possible, with at most three
archive reads at a time. The in-memory day cache serves subsequent tabs.

For a like-for-like comparison, health coverage, or a channel share, a usable
channel minute has counts for its active videos or an explicit no-live result.
Combined comparisons use minutes shared by every selected channel. The
overview continues to show reported totals and their coverage.

Tab titles and enablement live in the TABS mapping in insights.py. Each tab's
calculation has its own function there. Its layout and controls are in
static/insights.js. Removing a key from TABS removes its button and API route.
Keep the Video drill-down tab enabled if you want the overview's Inspect links.
