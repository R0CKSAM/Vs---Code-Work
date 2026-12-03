# Veto YouTube Live

The dashboard reads collector Parquet files and active journals from the
YouTube archive on Z:. It runs independently of the YouTube collector,
STREAM War Room, and RevenueLive.

## Open locally

Open http://127.0.0.1:8822/ on the machine running the dashboard.
From the workspace root:

~~~powershell
.\venv\Scripts\python.exe -m pip install -r '.\ETL\Yt Dash\requirements.txt'
.\venv\Scripts\python.exe '.\ETL\Yt Dash\app.py' bootstrap
.\venv\Scripts\python.exe '.\ETL\Yt Dash\app.py' serve
~~~

The default super admin signs in as `smarth.sarin@vetostreaming.com`.
For a new instance, the initial credentials are in instance/local-login.txt.
Keep the file private and remove the bootstrap note once it is no longer needed.
To set the password interactively:

~~~powershell
.\venv\Scripts\python.exe '.\ETL\Yt Dash\app.py' user --email smarth.sarin@vetostreaming.com --role admin
.\venv\Scripts\python.exe '.\ETL\Yt Dash\app.py' user --email reporting@example.com --role viewer
~~~

The server listens on loopback. For shared access, install Waitress, put an
HTTPS reverse proxy in front of it, set YT_DASH_TRUSTED_HOSTS to the approved
hostname, and run serve --https-cookie. Use a service account with read access
to the archive and a private writable --instance directory. Set --archive or
YT_DASH_ARCHIVE to the approved UNC path if the service account does not see
the mapped drive. Keep instance/ out of source control and protect it with
filesystem permissions. In HTTPS mode, the loopback proxy must overwrite
`X-Forwarded-For` with the connecting client's address for rate limiting.
For the office LAN, `start-lan.ps1` uses the existing ETL Nginx binary.
Supply the server certificate chain and private key in PEM format. Use a
certificate trusted by office browsers with a SAN for the address people
will open. The default listener is `https://ITVINTERN03.indiatvnews.com:8090/`
and its Waitress backend stays at `127.0.0.1:8823`.
The LAN listener accepts only viewer email/password logins. Create and
manage viewer accounts using the local dashboard on the ETL PC.
On this PC, TCP 8090 already has an inbound rule for the ETL Nginx binary
and the three War Room subnets. Leave off `-AllowFirewall` to reuse that rule.
Port 8090 is shared with the War Room launcher, so this launcher checks for
an existing listener and leaves it running if the port is in use.
The `-Hostname` option selects the hostname covered by the certificate.
For another port that requires a new rule, run with `-AllowFirewall` from elevated PowerShell.

~~~powershell
& '.\ETL\Yt Dash\start-lan.ps1' -Certificate 'C:\certs\yt-chain.pem' -PrivateKey 'C:\certs\yt-key.pem'
~~~

Allow up to four minutes for an upstream report response. A cold 31-day
all-channel query can take about two minutes on the network archive.

Passwords are hashed. Login and logout require CSRF tokens. Sessions expire
after eight hours, and password changes revoke existing sessions. Admins can
read the latest 100 audit events at /api/audit. Both roles can view and export
all dashboard data.

Admins can open **Manage viewers** from the dashboard header to create viewer
accounts, reset passwords, and disable or re-enable access. Disabling access
also revokes active sessions. Viewer account changes appear in the audit log.
The same screen can copy the sign-in URL and viewer emails. Create or reset a
viewer password to copy it on the immediate confirmation page. Set
`YT_DASH_SHARE_ORIGIN` to the approved HTTPS origin once a shared endpoint
is running so copied links use that address.

## How counts work

- A date selection can span up to 31 calendar days. Today's view refreshes
  every 30 seconds.
- The chart shows one-minute counts for a single day. For longer ranges, it
  shows the peak minute in each displayed band. The CSV always uses minute rows.
- Combined concurrency sums the last poll's reported counts for each channel
  within each minute. A person may appear in multiple streams. The latest and
  peak KPIs show how many selected channels reported counts at those times.
- Missing counts stay blank. An explicit no-live result contributes zero.
  Minutes with no reported counts appear as gaps. Historical dates can be partial.
- Chart.js and Flatpickr are served from the existing RevenueLive vendor assets.

## Dashboard views

The View menu in the header includes the overview and seven insight views.
Insight views load only when selected. The date and channel filters apply to
each view. Same-time comparison and Channel share use the
selected end date. The comparison loads up to seven prior dates.
Cold reads load selected channel files where possible, with at most three
archive reads at a time. The in-memory day cache serves subsequent views.

For a like-for-like comparison, health coverage, or a channel share, a usable
channel minute has counts for its active videos or an explicit no-live result.
Combined comparisons use minutes shared by every selected channel. The
overview continues to show reported totals and their coverage.

Insight titles and enablement live in the TABS mapping in insights.py. Each view's
calculation has its own function there. Its layout and controls are in
static/insights.js. Removing a key from TABS removes its menu option and API route.
Keep the Video drill-down view enabled if you want the overview's Inspect links.

From the workspace root, run the audience and access checks with:

~~~powershell
.\venv\Scripts\python.exe -m unittest discover -s 'ETL/Yt Dash' -p 'test_audience.py' -v
~~~
