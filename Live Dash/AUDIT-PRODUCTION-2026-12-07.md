# STREAM Live Dash — production readiness audit

Date: 7 December 2026, Asia/Kolkata.

## Verdict

**The application passes the implemented checks and is ready for a controlled internal LAN pilot after the remaining deployment gates. Full production rollout is not signed off yet.**

The HTTPS endpoint works from this host. The current Windows account is not an administrator, so it could not install the required inbound firewall rule. Access from a second physical device remains unverified. Client certificate trust, the first administrator password change, a stable host address and an operational hosting/backup plan must be completed before broad rollout.

## Delivered

- Separated Overview, Channels, Geography, Platforms & OS, and Data status. Only the selected view's charts load and refresh; filters remain shared. Mobile starts with a collapsible filter panel, and navigation supports keyboard arrows/Home/End and labeled tab panels.
- Added sign-in, sign-out, password change and administrator user management. Admins create Viewer/Admin accounts, rename them, change roles, disable/re-enable accounts, reset temporary passwords and inspect access events. Public self-registration is disabled.
- Passwords are salted Argon2id hashes using 19 MiB, two iterations and one lane. Password hashing follows the [OWASP password-storage guidance](https://cheatsheetseries.owasp.org/cheatsheets/Password_Storage_Cheat_Sheet.html). No plaintext password is stored in the account database. The initial temporary handoff is a separate owner-restricted file that must be deleted after use.
- Session identifiers are random, stored hashed server-side, HttpOnly and SameSite Strict; HTTPS cookies are Secure. Sessions expire after 30 idle minutes or 12 hours maximum. Logout, password changes/resets, disabling users and role changes revoke affected sessions. Last-active-admin protection is transactional.
- Added login and password-change throttling, same-origin and CSRF checks, strict host/network allowlists, bounded JSON payloads, security headers and generic unexpected-error responses.
- Removed raw cookie, query-string, URL and referrer fields from filter/value APIs. Account forms use POST even when JavaScript has not initialized. Proxy logs omit request URLs, and temporary audit credentials were rotated after the fallback-form test found a URL submission issue.
- Replaced the prototype HTTP server with Waitress on loopback. LAN traffic uses Caddy HTTPS on port 8789, with an internal CA and certificate renewal. The official Caddy 2.11.9 archive was checked against its release checksum and GitHub asset SHA-256. The [Caddy documentation](https://caddyserver.com/docs/automatic-https) explains why each client must trust the private CA.
- Restricted runtime data, account files, CA private keys and logs with Windows ACLs to the current Windows owner, Administrators and SYSTEM. Only public certificates are exported in `LAN Access`.
- Added bounded shared analytics snapshots and simultaneous-request coalescing. Authentication uses a separate SQLite database so it does not wait for a DuckDB analytics scan.
- Added local user recovery, a verified account/config/reference/CA backup script, graceful start/stop of the backend and HTTPS proxy, and startup at this Windows user's sign-in.
- Existing nine KPI formulas remain intact. The average-watch-time card now visibly flags low channel-name coverage; that average describes a subset of requests.

## Verification

| Check | Result / evidence |
|---|---|
| Automated checks | **44 pass**: ingestion/deduplication, KPI definitions, chart grouping, mappings, UA enrichment, auth expiry/revocation, role enforcement, CSRF/origin/host/network checks, sensitive-field rejection, input limits, last-admin protection, password throttling, session persistence and request coalescing |
| Chrome over real HTTPS | Pass: login, nine-card Overview, one active view, hidden charts not fetched, channel isolation/global filtering, GEO grouping, platform/OS charts, CSV downloads, mobile overflow, user creation/disable/enable/reset, mandatory password change, viewer denial of admin API, logout; **zero runtime exceptions** |
| Browser artifacts | `data/browser-qa/result.json` and desktop/mobile/admin/login PNGs |
| TLS | Python certificate validation and Chrome HTTPS succeeded with the generated CA; no certificate-verification bypass was used |
| LAN listener | Caddy listens on 8789; the backend remains bound to 127.0.0.1:8788 |
| Concurrent readers | Eight authenticated simultaneous readers returned HTTP 200 and the same snapshot; approximately **2.27 seconds total**, max response 2.27 seconds. This is a small LAN test, not a capacity guarantee. `data/lan_load_check.json` |
| Dependency scan | 24 resolved Python packages checked against OSV. Updated urllib3 from 2.6.3 to **2.8.0** after advisories were found; recheck: **zero known findings**. `data/dependency-audit.json`, `requirements-lock.txt` |
| Restart | Backend and TLS proxy stopped and restarted gracefully; local account/reference files and ingestion progress remained |
| Account backup | `tools/backup_access.py` uses SQLite's consistent backup API, integrity checking, a ZIP verification pass and SHA-256 manifest verification. Backups exclude the plaintext bootstrap handoff and today's request database |
| Temporary audit accounts | Created only for the audit and removed after checks; access audit events are retained |

## Remaining deployment gates

1. **Firewall:** an administrator must run `Enable LAN Firewall.ps1` on this server. The prepared rule allows only the Caddy executable, TCP 8789, Domain/Private profiles and local-subnet clients. No broad firewall disable was performed.
2. **First administrator:** use username `admin` and the protected temporary password in `data/initial-admin.txt`. Change it at first sign-in and delete the handoff file. Create named employee accounts instead of sharing admin credentials.
3. **Client trust / second-device test:** distribute the public `LAN Access` folder through your approved internal channel. Run its certificate installer once per Windows user (or use organizational certificate deployment). Confirm login, charts and a CSV download from one real client. This has not been tested from another physical device.
4. **Host operation:** reserve 192.168.50.134. The current Startup shortcut runs at this user's sign-in; it is not a Windows service, unattended-boot arrangement or crash-recovery supervisor. For 24/7 hosting, IT must provision the host/service account and its S3 access. Keep the host awake meanwhile.
5. **Recovery:** the verified backup is local. Arrange an approved protected off-host copy and perform a controlled restore drill before relying on this as a production service. Backups contain CA private keys and password hashes; do not distribute them as a client bundle.

## Analytics limits that remain explicit

- This service retains **today's data only**, in IST. Midnight pruning does not delete accounts, CA files, reference snapshots or audit history.
- Distinct cliIP is a connection identifier, not a verified person. A shared IP can appear in several channel/platform/OS groups; group totals are not additive.
- New/returning devices currently follow the saved Grafana definition based on one/multiple app sessions **within today's filtered data**. They are not lifetime acquisition/retention cohorts.
- Watch time estimates six seconds per eligible numbered TS request. Retries/seeks and incomplete source delivery can affect it.
- The average-watch-time formula requires a populated `channel_name`; current coverage is very low. Its warning must remain visible. Full business-metric parity with Grafana was not established in this deployment audit.
- Enriched platform/OS labels are inferred from reported UAs; medium/high-confidence lookup values can still be wrong. The adapter avoids the inconsistent ETL device-type classification and preserves explicit Fire TV precedence. These labels can differ from Grafana's original groups.
- This audit covers implemented controls and the recorded tests; it is not an independent penetration test or a guarantee of zero defects.

## Operator commands

Run from PowerShell using the quoted paths:

```powershell
& "D:\Vs - Code Work\Live Dash\manage.ps1" -Action Start
& "D:\Vs - Code Work\Live Dash\manage.ps1" -Action Status
& "D:\Vs - Code Work\Live Dash\manage.ps1" -Action Stop
& "D:\Vs - Code Work\venv\Scripts\python.exe" "D:\Vs - Code Work\Live Dash\tools\backup_access.py"
& "D:\Vs - Code Work\venv\Scripts\python.exe" "D:\Vs - Code Work\Live Dash\tools\manage_users.py" --reset admin
```

The last command prompts privately for a replacement temporary password. Never pass passwords as shell arguments.


## Follow-up: existing Raj/MFA ports

Read the Raj project launchers and LAN guides: Media Reporting uses 8000, Background Remover 6805, and the MFA demo uses Vite 5173 with a Worker backend on 8787. None was listening on this host during inspection. No enabled explicit-port rules matching those application ports were found in the readable rules; the old named Media Reporting/Background Remover rules were absent. The active Domain profile reports BlockInbound/AllowOutbound. Rules scoped to Windows services or Store packages are not reusable Caddy permissions.

At the user's request to try an older port without changing the firewall, added an HTTPS alias on 8000 after confirming it was free. Both 8000 and 8789 pass local certificate validation and redirect anonymous requests to sign-in; anonymous analytics returns 401. No firewall policy was modified. Remote reachability of either address remains unverified pending a second-device test. Port 8000 is occupied by this alias until removed; Raj's Media Reporting app cannot use the same port simultaneously. Evidence: data/lan_port_audit.json. LAN Access/Test Connection.ps1 performs a read-only client connectivity check.


## Follow-up: Networks view

Added ISP/provider and ASN breakdowns with exact distinct cliIP counts, shared dashboard filters, time ranges, provider/ASN grouping, ranked bars, search, detail table and CSV. The existing ETL provider reference is copied locally and loaded once; no network lookups are performed while browsing. Missing/unmapped ASNs remain visible. Provider names describe ASN owners, which may be ISPs, hosting networks or CDNs; registration country is not viewer location.

The automated suite now has 49 passing checks. A fixed-window live check matched the existing KPI total exactly (9,769 IPs over 9,731,853 requests); provider names resolved for 99.99% of requests. Counts per provider/ASN are non-additive; no device IDs are used for these counts. Deployment gates in the original verdict still apply.
